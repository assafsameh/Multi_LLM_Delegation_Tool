import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import type { OrchestratorResult } from '../core/results/result.js';
import type { StatusView, TaskManager } from '../core/tasks/task-manager.js';
import type { TaskStatus } from '../core/capabilities/types.js';

export type StatusOutput =
  | { ok: true; status: StatusView }
  | { ok: false; error: OrchestratorErrorJSON };

export type ResultOutput =
  | { ok: true; result: OrchestratorResult }
  | { ok: true; pending: true; status: TaskStatus }
  | { ok: false; error: OrchestratorErrorJSON };

export type CancelOutput =
  | { ok: true; cancellation: string }
  | { ok: false; error: OrchestratorErrorJSON };

function requireTaskId(argv: string[]): string {
  const id = argv[0];
  if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <taskId>');
  return id;
}

function asError(e: unknown): { ok: false; error: OrchestratorErrorJSON } {
  if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
  const wrapped = new OrchestratorError(
    'HOST_INTEGRATION_ERROR',
    e instanceof Error ? e.message : 'Unknown host error',
  );
  return { ok: false, error: wrapped.toJSON() };
}

/** `/ai:status <taskId>` — structured, secret-free metadata. */
export function runStatusCommand(argv: string[], tm: TaskManager): StatusOutput {
  try {
    return { ok: true, status: tm.status(requireTaskId(argv)) };
  } catch (e) {
    return asError(e);
  }
}

/** `/ai:result <taskId>` — stored result, typed terminal error, or truthful pending. */
export function runResultCommand(argv: string[], tm: TaskManager): ResultOutput {
  try {
    const outcome = tm.result(requireTaskId(argv));
    if (outcome.state === 'completed') return { ok: true, result: outcome.result };
    if (outcome.state === 'pending') return { ok: true, pending: true, status: outcome.status };
    return { ok: false, error: outcome.error };
  } catch (e) {
    return asError(e);
  }
}

/** `/ai:cancel <taskId>` — honest cancellation outcome. */
export async function runCancelCommand(argv: string[], tm: TaskManager): Promise<CancelOutput> {
  try {
    const result = await tm.cancel(requireTaskId(argv));
    return { ok: true, cancellation: result.outcome };
  } catch (e) {
    return asError(e);
  }
}
