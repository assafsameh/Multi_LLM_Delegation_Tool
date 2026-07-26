import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { CapabilityDiscovery } from '../../core/capabilities/capability-discovery.js';
import { CommonCapabilityEngine } from '../../core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../core/capabilities/native-engine.js';
import type { OrchestratorConfig } from '../../core/config/config-schema.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import { ProviderRegistry } from '../../core/providers/provider-registry.js';
import { LeaseManager } from '../../core/persistence/lease.js';
import { TaskManager } from '../../core/tasks/task-manager.js';
import { HandoffEngine } from '../../core/workflows/handoff-engine.js';
import { WorkflowEngine } from '../../core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../core/workflows/workflow-registry.js';
import { registerBuiltinWorkflows } from '../../core/workflows/definitions/index.js';
import { VerificationEngine } from '../../core/verification/verification-engine.js';
import { ExecaProcessRunner, type ProcessRunner } from '../../core/verification/process-runner.js';
import { detectProjectCommand, nodeWorkspaceFs } from '../../core/verification/command-resolver.js';
import { recoverInterrupted, type RecoverySummary } from '../../core/persistence/recovery.js';
import type { RetentionPolicy } from '../../core/persistence/retention.js';
import { openPersistence, type Persistence } from '../../persistence/open-persistence.js';
import { runCapabilitiesCommand } from '../../cli/capabilities-command.js';
import { runCommonCommand } from '../../cli/common-commands.js';
import { runNativeCommand } from '../../cli/native-command.js';
import { runCancelCommand, runResultCommand, runStatusCommand } from '../../cli/task-commands.js';
import { runWorkflowCommand } from '../../cli/workflow-command.js';
import {
  runTaskCleanupCommand,
  runTaskInspectCommand,
  runTaskListCommand,
  runWorkflowInspectCommand,
  runWorkflowListCommand,
  runWorkflowRetryCommand,
  type PersistenceCommandDeps,
} from '../../cli/persistence-commands.js';
import {
  runResumePlanCommand,
  runResumeCommand,
  runResolveInterruptionCommand,
  type ResumeCommandDeps,
} from '../../cli/resume-commands.js';

export interface ClaudeCodeHostOptions {
  registry: ProviderRegistry;
  config?: OrchestratorConfig;
  host?: string;
  primaryAgent?: string;
  logger?: Logger;
  /** Root the verification runner is confined to (default process.cwd()). */
  workspaceRoot?: string;
  /** Injectable process runner for deterministic tests (default ExecaProcessRunner). */
  processRunner?: ProcessRunner;
  /** Injectable durable persistence (default: derived from config.taskStore, else in-memory). */
  persistence?: Persistence;
}

export type HostOutput = { ok: boolean; [key: string]: unknown };

/**
 * First real Host Adapter (host ≠ provider). Holds ONE session-scoped TaskManager and one
 * set of engines/discovery alive for the whole host session, so background task ids stay
 * valid across `dispatch` calls (status/result/cancel see the same in-memory state).
 * Durable persistence is opt-in (`taskStore.type = sqlite`): the TaskManager writes through
 * to the durable store and the workflow engine persists run state; startup recovery classifies
 * unfinished work as `interrupted` (never auto-resumes). The core stays host-independent; this
 * adapter only wires it. See docs/task-persistence.md.
 */
export class ClaudeCodeHost {
  private readonly taskManager: TaskManager;
  private readonly common: CommonCapabilityEngine;
  private readonly native: NativeCapabilityEngine;
  private readonly discovery: CapabilityDiscovery;
  private readonly workflowEngine: WorkflowEngine;
  private readonly handoffEngine: HandoffEngine;
  private readonly persistence: Persistence;
  private readonly retention: RetentionPolicy;
  /** Registered workflow definitions (needed for resume command definition lookup). */
  private readonly workflows: WorkflowRegistry;
  /** Stable per-host owner id for execution leases (double-resume guard). */
  private readonly leaseOwnerId: string;
  /** What startup recovery reclassified as interrupted (host-restart safe recovery). */
  readonly recovery: RecoverySummary;

  constructor(options: ClaudeCodeHostOptions) {
    const host = options.host ?? 'claude-code';
    const primaryAgent = options.primaryAgent ?? 'claude';

    // Per-host stable owner id for execution leases (double-resume guard).
    this.leaseOwnerId = `${host}:${process.pid}:${randomUUID()}`;

    // Build the workflow registry BEFORE recovery so resolveDefinition is available.
    this.workflows = new WorkflowRegistry();
    registerBuiltinWorkflows(this.workflows);

    // Durable persistence (default in-memory). Recovery runs at startup, BEFORE the
    // TaskManager/engine touch the store: non-terminal work becomes `interrupted`.
    this.persistence = options.persistence ?? openPersistence(persistenceOptions(options.config));
    this.retention = options.config?.taskStore.retention ?? {};
    this.recovery = recoverInterrupted({
      runStore: this.persistence.runStore,
      taskStore: this.persistence.taskStore,
      // Derive and attach a resume assessment during recovery (NEVER auto-resumes).
      resolveDefinition: (wfId) => this.workflows.get(wfId),
    });

    this.taskManager = new TaskManager({
      store: this.persistence.taskStore,
      ...(options.config
        ? {
            config: {
              maxConcurrent: options.config.concurrency.maxConcurrent,
              ...(options.config.concurrency.providerLimits
                ? { providerLimits: options.config.concurrency.providerLimits }
                : {}),
            },
          }
        : {}),
      ...(options.logger ? { logger: options.logger } : {}),
    });

    const engineOpts = {
      host,
      primaryAgent,
      taskManager: this.taskManager,
      ...(options.config ? { config: options.config } : {}),
    };
    this.common = new CommonCapabilityEngine(options.registry, engineOpts);
    this.native = new NativeCapabilityEngine(options.registry, engineOpts);
    this.discovery = new CapabilityDiscovery(
      options.registry,
      options.config ? { config: options.config } : {},
    );

    const workspaceRoot = options.workspaceRoot ?? process.cwd();
    const verification = new VerificationEngine(options.processRunner ?? new ExecaProcessRunner(), {
      taskManager: this.taskManager,
      workspaceRoot,
      host,
      primaryAgent,
    });
    const leaseManager = new LeaseManager(this.persistence.runStore);
    this.workflowEngine = new WorkflowEngine({
      workflows: this.workflows,
      providers: options.registry,
      discovery: this.discovery,
      common: this.common,
      native: this.native,
      taskManager: this.taskManager,
      verification,
      runStore: this.persistence.runStore,
      leaseManager,
      leaseOwnerId: this.leaseOwnerId,
      workspaceRoot,
      detect: () => detectProjectCommand(nodeWorkspaceFs(workspaceRoot)),
      host,
      primaryAgent,
      ...(options.config ? { config: options.config } : {}),
    });
    this.handoffEngine = new HandoffEngine({
      providers: options.registry,
      discovery: this.discovery,
      common: this.common,
      native: this.native,
      host,
      primaryAgent,
    });
  }

  private static readonly COMMANDS = [
    'review',
    'challenge',
    'delegate',
    'consult',
    'capabilities',
    'native',
    'workflow',
    'task',
    'status',
    'result',
    'cancel',
  ] as const;

  private persistenceDeps(): PersistenceCommandDeps {
    return {
      runStore: this.persistence.runStore,
      taskStore: this.persistence.taskStore,
      workflowEngine: this.workflowEngine,
      retention: this.retention,
    };
  }

  private resumeDeps(): ResumeCommandDeps {
    return {
      runStore: this.persistence.runStore,
      workflows: this.workflows,
      workflowEngine: this.workflowEngine,
      leaseOwnerId: this.leaseOwnerId,
    };
  }

  /** Releases durable resources (closes the SQLite connection). Idempotent. */
  close(): void {
    this.persistence.close();
  }

  /** Routes a host command to the shared core (canonical generic/native surface). */
  async dispatch(command: string, args: string[]): Promise<HostOutput> {
    switch (command) {
      case 'help':
        return {
          ok: true,
          commands: [...ClaudeCodeHost.COMMANDS],
          usage: {
            common: '/ai:<review|challenge|delegate|consult> --provider <id> [--objective <text>] [--access <mode>] [--background]',
            capabilities: '/ai:capabilities [--provider <id>]',
            native: '/ai:native --provider <id> --capability <id> [--input <json>] [--allow-write] [--allow-unredacted] [--background]',
            workflowRescue:
              '/ai:workflow rescue --provider <id> --prompt "<problem>" [--access read-only|workspace-write] [--verify-command "<cmd>"]... [--verify-required] [--verify-continue-after-failure] [--timeout-ms <n>]',
            workflowHandoff:
              '/ai:workflow handoff --provider <id> --objective "<text>" [--mode context-only|new-provider-session|native-session-transfer] [--allow-unredacted] [--timeout-ms <n>]',
            workflowInspect:
              '/ai:workflow <list [--status <s>] [--workflow <id>] | inspect <workflowRunId> | retry <workflowRunId> [--access <mode>]>',
            workflowResume:
              '/ai:workflow <resume-plan <id> | resume <id> [--access <mode>] | resolve-interruption <id> --write-outcome <applied|not-applied|unknown> [--evidence <text>]...>',
            task: '/ai:<status|result|cancel> <taskId>',
            taskInspect: '/ai:task <list | inspect <taskId> | cleanup>',
          },
          safety: {
            defaultAccess: 'read-only; workspace-write requires explicit --access workspace-write',
            rescueApply: 'apply step runs only with explicit workspace-write authorization AND a provider-supported write capability; otherwise skipped transparently',
            rescueVerification: 'verify-execution runs deterministic commands (exit-code driven); an LLM opinion is not verification evidence and can never produce or upgrade "verified"',
            handoffTransfer: 'native-session-transfer is reported only when a provider advertises a native session-import capability; context copying is never labelled a session transfer',
            cancellation: 'a workflow that stops waiting does NOT imply the provider process was terminated unless confirmed',
            persistence: 'durable persistence does not mean automatic continuation; after a host restart unfinished work is classified "interrupted" and requires explicit retry or resume (write authorization must be re-supplied)',
            resume: 'resume continues the SAME interrupted run from the next safe step; it is always explicit (startup never auto-resumes), lease-guarded (one resume at a time), and never re-runs an interrupted non-idempotent write (those require resolve-interruption or retry-from-start)',
          },
        };
      case 'capabilities':
        return runCapabilitiesCommand(args, this.discovery);
      case 'native':
        return runNativeCommand(args, this.native);
      case 'workflow':
        // Persistence subcommands (list/inspect/retry) vs. running a workflow (rescue/handoff).
        if (args[0] === 'list') return runWorkflowListCommand(args.slice(1), this.persistence.runStore);
        if (args[0] === 'inspect') return runWorkflowInspectCommand(args.slice(1), this.persistence.runStore);
        if (args[0] === 'retry') return runWorkflowRetryCommand(args.slice(1), this.persistenceDeps());
        // Resume subcommands: continue the SAME interrupted run.
        if (args[0] === 'resume-plan') return runResumePlanCommand(args.slice(1), this.resumeDeps());
        if (args[0] === 'resume') return runResumeCommand(args.slice(1), this.resumeDeps());
        if (args[0] === 'resolve-interruption') return runResolveInterruptionCommand(args.slice(1), this.resumeDeps());
        return runWorkflowCommand(args, {
          workflowEngine: this.workflowEngine,
          handoffEngine: this.handoffEngine,
        });
      case 'task':
        if (args[0] === 'list') return runTaskListCommand(this.persistence.taskStore);
        if (args[0] === 'inspect') return runTaskInspectCommand(args.slice(1), this.persistence.taskStore);
        if (args[0] === 'cleanup') return runTaskCleanupCommand(this.persistenceDeps());
        return {
          ok: false,
          error: new OrchestratorError(
            'INVALID_TASK',
            `Unknown task subcommand '${args[0] ?? ''}'`,
          ).toJSON(),
        };
      case 'status':
        return runStatusCommand(args, this.taskManager);
      case 'result':
        return runResultCommand(args, this.taskManager);
      case 'cancel':
        return runCancelCommand(args, this.taskManager);
      default:
        return runCommonCommand([command, ...args], this.common);
    }
  }
}

/** Maps config.taskStore to persistence options (default in-memory when unconfigured). */
function persistenceOptions(config?: OrchestratorConfig): Parameters<typeof openPersistence>[0] {
  const ts = config?.taskStore;
  if (!ts || ts.type === 'memory') return { type: 'memory' };
  return { type: 'sqlite', ...(ts.sqlite ? { sqlite: ts.sqlite } : {}) };
}
