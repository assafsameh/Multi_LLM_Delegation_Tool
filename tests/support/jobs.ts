import type { TaskJob } from '../../src/core/tasks/task-manager.js';
import type { AnyTask } from '../../src/core/tasks/task-status.js';
import type { OrchestratorResult } from '../../src/core/results/result.js';
import type { CancelResult } from '../../src/core/providers/provider.js';

export function makeTask(
  id: string,
  providerId = 'fake',
  executionMode: 'foreground' | 'background' = 'foreground',
): AnyTask {
  return {
    id,
    kind: 'common',
    type: 'review',
    providerId,
    objective: 'x',
    context: { objective: 'x' },
    executionMode,
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

export function baseResult(task: AnyTask): OrchestratorResult {
  return {
    taskId: task.id,
    provider: task.providerId,
    capabilityType: task.kind === 'common' ? 'common' : 'native',
    capabilityId: task.kind === 'common' ? task.type : task.capabilityId,
    status: 'completed',
    metadata: {
      execution: {
        host: 'h',
        primaryAgent: 'a',
        provider: task.providerId,
        executionToken: 't',
        independent: true,
      },
      durationMs: 0,
      advisory: true,
    },
  };
}

export interface Controllable {
  job: TaskJob;
  /** Resolves once the job's execute has been invoked (i.e. it started running). */
  started: Promise<void>;
  finish(): void;
  fail(err: Error): void;
  invoked(): boolean;
  aborted(): boolean;
}

export interface ControllableOptions {
  id: string;
  providerId?: string;
  executionMode?: 'foreground' | 'background';
  timeoutMs?: number;
  cancel?: () => Promise<CancelResult>;
}

/** A job whose execution is manually controlled, for scheduler/concurrency tests. */
export function controllableJob(opts: ControllableOptions): Controllable {
  const task = makeTask(opts.id, opts.providerId, opts.executionMode);
  let invoked = false;
  let aborted = false;
  let resolveExec!: (r: OrchestratorResult) => void;
  let rejectExec!: (e: Error) => void;
  let markStarted!: () => void;
  const started = new Promise<void>((res) => {
    markStarted = res;
  });

  const job: TaskJob = {
    task,
    timeoutMs: opts.timeoutMs ?? 1000,
    execute: (signal: AbortSignal) =>
      new Promise<OrchestratorResult>((resolve, reject) => {
        invoked = true;
        resolveExec = resolve;
        rejectExec = reject;
        signal.addEventListener('abort', () => {
          aborted = true;
        });
        markStarted();
      }),
    ...(opts.cancel ? { cancel: opts.cancel } : {}),
  };

  return {
    job,
    started,
    finish: () => resolveExec(baseResult(task)),
    fail: (err: Error) => rejectExec(err),
    invoked: () => invoked,
    aborted: () => aborted,
  };
}
