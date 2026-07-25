import { randomUUID } from 'node:crypto';
import { redactText } from '../context/context-redactor.js';
import { buildExecutionIdentity } from '../providers/execution-identity.js';
import type { OrchestratorResult } from '../results/result.js';
import { TaskManager, type TaskJob } from '../tasks/task-manager.js';
import type { NativeTask } from '../tasks/native-task.js';
import { assertWithinWorkspace, parseSafeCommand } from './command-safety.js';
import {
  computeOverallOutcome,
  type CommandOutcome,
  type CommandSource,
  type VerificationCommandResult,
  type VerificationEvidence,
} from './evidence.js';
import type { ProcessRunner } from './process-runner.js';

const OUTPUT_LIMIT = 2000;

export interface VerificationEngineOptions {
  taskManager: TaskManager;
  workspaceRoot: string;
  host: string;
  primaryAgent: string;
}

export interface RunVerificationParams {
  providerId: string;
  commands: string[];
  source: CommandSource;
  cwd?: string;
  timeoutMs: number;
  perCommandTimeoutMs?: number;
  continueAfterFailure?: boolean;
  taskId?: string;
}

/**
 * Executes deterministic verification commands through the shared TaskManager (reusing its
 * lifecycle/cancellation), producing structured, secret-redacted evidence. Never asks an LLM
 * whether a fix works — pass/fail is entirely exit-code driven.
 */
export class VerificationEngine {
  constructor(
    private readonly runner: ProcessRunner,
    private readonly options: VerificationEngineOptions,
  ) {}

  async run(params: RunVerificationParams): Promise<VerificationEvidence> {
    if (params.commands.length === 0) {
      return {
        attempted: false,
        commandSource: params.source,
        commands: [],
        overallOutcome: 'not_run',
        reason: 'verification-unavailable',
      };
    }

    const taskId = params.taskId ?? randomUUID();
    const execution = buildExecutionIdentity({
      host: this.options.host,
      primaryAgent: this.options.primaryAgent,
      provider: params.providerId,
    });
    const task: NativeTask = {
      id: taskId,
      kind: 'native',
      providerId: params.providerId,
      capabilityId: 'verify-execution',
      input: { commands: params.commands },
      executionMode: 'foreground',
      timeoutMs: params.timeoutMs,
    };

    const job: TaskJob = {
      task,
      timeoutMs: params.timeoutMs,
      execute: async (signal): Promise<OrchestratorResult> => {
        const evidence = await this.runCommands(params, signal);
        return {
          taskId,
          provider: params.providerId,
          capabilityType: 'native',
          capabilityId: 'verify-execution',
          status: 'completed',
          nativeResult: evidence,
          metadata: { execution, durationMs: evidence.durationMs ?? 0, advisory: true },
        };
      },
    };

    const record = this.options.taskManager.submit(job);
    const done = await this.options.taskManager.waitFor(record.task.id);
    if (done.result?.nativeResult) return done.result.nativeResult as VerificationEvidence;

    // Task-level timeout/cancel/failure (rare — runCommands self-bounds). Report truthfully.
    const code = done.error?.code;
    return {
      attempted: true,
      commandSource: params.source,
      commands: params.commands.map((command) => ({
        command,
        workingDirectory: params.cwd ?? this.options.workspaceRoot,
        outcome: 'not_run' as CommandOutcome,
      })),
      overallOutcome: code === 'TASK_TIMED_OUT' ? 'timed_out' : code === 'TASK_CANCELLED' ? 'cancelled' : 'inconclusive',
      reason: code ?? 'unknown',
    };
  }

  private async runCommands(
    params: RunVerificationParams,
    signal: AbortSignal,
  ): Promise<VerificationEvidence> {
    const startedAt = Date.now();
    const deadline = startedAt + params.timeoutMs;
    const cwd = params.cwd ?? this.options.workspaceRoot;
    const results: VerificationCommandResult[] = [];
    let stop = false;

    for (const command of params.commands) {
      if (stop || signal.aborted) {
        results.push({ command, workingDirectory: cwd, outcome: 'not_run' });
        continue;
      }
      let argv: string[];
      try {
        argv = parseSafeCommand(command);
        assertWithinWorkspace(this.options.workspaceRoot, cwd);
      } catch (e) {
        results.push({
          command,
          workingDirectory: cwd,
          outcome: 'failed',
          stderrSummary: e instanceof Error ? e.message : 'unsafe command',
        });
        if (!params.continueAfterFailure) stop = true;
        continue;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        results.push({ command, workingDirectory: cwd, outcome: 'not_run' });
        continue;
      }
      const timeoutMs = params.perCommandTimeoutMs
        ? Math.min(params.perCommandTimeoutMs, remaining)
        : remaining;

      const cmdStart = Date.now();
      const proc = await this.runner.run(argv, { cwd, signal, timeoutMs });
      const outcome: CommandOutcome = proc.cancelled
        ? 'cancelled'
        : proc.timedOut
          ? 'timed_out'
          : proc.exitCode === 0
            ? 'passed'
            : 'failed';
      results.push({
        command,
        workingDirectory: cwd,
        ...(proc.exitCode !== null ? { exitCode: proc.exitCode } : {}),
        outcome,
        stdoutSummary: summarize(proc.stdout),
        stderrSummary: summarize(proc.stderr),
        durationMs: Date.now() - cmdStart,
      });
      if (outcome === 'cancelled') stop = true;
      else if (outcome === 'failed' && !params.continueAfterFailure) stop = true;
    }

    const completed = Date.now();
    return {
      attempted: true,
      commandSource: params.source,
      commands: results,
      overallOutcome: computeOverallOutcome(results),
      startedAt: new Date(startedAt).toISOString(),
      completedAt: new Date(completed).toISOString(),
      durationMs: completed - startedAt,
    };
  }
}

/** Truncates and redacts command output before it is stored/returned. */
function summarize(text: string): string {
  const clipped = text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}…[truncated]` : text;
  return redactText(clipped).trim();
}
