import type { Logger } from 'pino';
import { CapabilityDiscovery } from '../../core/capabilities/capability-discovery.js';
import { CommonCapabilityEngine } from '../../core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../core/capabilities/native-engine.js';
import type { OrchestratorConfig } from '../../core/config/config-schema.js';
import { ProviderRegistry } from '../../core/providers/provider-registry.js';
import { TaskManager } from '../../core/tasks/task-manager.js';
import { HandoffEngine } from '../../core/workflows/handoff-engine.js';
import { WorkflowEngine } from '../../core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../core/workflows/workflow-registry.js';
import { registerBuiltinWorkflows } from '../../core/workflows/definitions/index.js';
import { runCapabilitiesCommand } from '../../cli/capabilities-command.js';
import { runCommonCommand } from '../../cli/common-commands.js';
import { runNativeCommand } from '../../cli/native-command.js';
import { runCancelCommand, runResultCommand, runStatusCommand } from '../../cli/task-commands.js';
import { runWorkflowCommand } from '../../cli/workflow-command.js';

export interface ClaudeCodeHostOptions {
  registry: ProviderRegistry;
  config?: OrchestratorConfig;
  host?: string;
  primaryAgent?: string;
  logger?: Logger;
}

export type HostOutput = { ok: boolean; [key: string]: unknown };

/**
 * First real Host Adapter (host ≠ provider). Holds ONE session-scoped TaskManager and one
 * set of engines/discovery alive for the whole host session, so background task ids stay
 * valid across `dispatch` calls (status/result/cancel see the same in-memory state). No
 * durable persistence (V1). The core stays host-independent; this adapter only wires it.
 */
export class ClaudeCodeHost {
  private readonly taskManager: TaskManager;
  private readonly common: CommonCapabilityEngine;
  private readonly native: NativeCapabilityEngine;
  private readonly discovery: CapabilityDiscovery;
  private readonly workflowEngine: WorkflowEngine;
  private readonly handoffEngine: HandoffEngine;

  constructor(options: ClaudeCodeHostOptions) {
    const host = options.host ?? 'claude-code';
    const primaryAgent = options.primaryAgent ?? 'claude';

    this.taskManager = new TaskManager({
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

    const workflows = new WorkflowRegistry();
    registerBuiltinWorkflows(workflows);
    this.workflowEngine = new WorkflowEngine({
      workflows,
      providers: options.registry,
      discovery: this.discovery,
      common: this.common,
      native: this.native,
      taskManager: this.taskManager,
      host,
      primaryAgent,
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
    'status',
    'result',
    'cancel',
  ] as const;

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
              '/ai:workflow rescue --provider <id> --prompt "<problem>" [--access read-only|workspace-write] [--timeout-ms <n>]',
            workflowHandoff:
              '/ai:workflow handoff --provider <id> --objective "<text>" [--mode context-only|new-provider-session|native-session-transfer] [--allow-unredacted] [--timeout-ms <n>]',
            task: '/ai:<status|result|cancel> <taskId>',
          },
          safety: {
            defaultAccess: 'read-only; workspace-write requires explicit --access workspace-write',
            rescueApply: 'apply step runs only with explicit workspace-write authorization AND a provider-supported write capability; otherwise skipped transparently',
            handoffTransfer: 'native-session-transfer is reported only when a provider advertises a native session-import capability; context copying is never labelled a session transfer',
            cancellation: 'a workflow that stops waiting does NOT imply the provider process was terminated unless confirmed',
          },
        };
      case 'capabilities':
        return runCapabilitiesCommand(args, this.discovery);
      case 'native':
        return runNativeCommand(args, this.native);
      case 'workflow':
        return runWorkflowCommand(args, {
          workflowEngine: this.workflowEngine,
          handoffEngine: this.handoffEngine,
        });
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
