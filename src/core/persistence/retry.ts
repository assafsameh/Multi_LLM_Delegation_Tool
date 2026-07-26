import { OrchestratorError } from '../errors/orchestrator-error.js';
import { TERMINAL_RUN_STATUSES, type PersistedWorkflowRun } from './records.js';
import { isoAt } from './serialization.js';

export interface RetryOptions {
  newRunId: string;
  /** Re-supplied access authorization; write authorization is NEVER inherited from the original. */
  accessMode?: string;
  now?: () => number;
}

/**
 * A run is retryable when it is `interrupted` or terminal. In-flight runs
 * (`created`/`running`) are ineligible — they are still active.
 */
export function assertRetryEligible(run: PersistedWorkflowRun): void {
  const eligible = run.status === 'interrupted' || TERMINAL_RUN_STATUSES.has(run.status);
  if (!eligible) {
    throw new OrchestratorError(
      'INVALID_TASK',
      `Workflow run '${run.workflowRunId}' is not retryable (status '${run.status}')`,
    );
  }
}

/**
 * Builds a NEW workflow run linked to the original. Re-runs from the start (V1): the
 * original validated input is reused, but steps/output/evidence/provider-session metadata
 * are dropped, and stale write authorization is NOT inherited — write access must be
 * re-supplied explicitly. The original run is left unchanged.
 */
export function buildRetryRun(original: PersistedWorkflowRun, opts: RetryOptions): PersistedWorkflowRun {
  const at = isoAt((opts.now ?? Date.now)());
  const run: PersistedWorkflowRun = {
    workflowRunId: opts.newRunId,
    workflowId: original.workflowId,
    status: 'created',
    input: original.input,
    accessMode: opts.accessMode ?? 'read-only',
    steps: [],
    attempt: original.attempt + 1,
    retryOfWorkflowRunId: original.workflowRunId,
    createdAt: at,
    updatedAt: at,
  };
  if (original.providerId !== undefined) run.providerId = original.providerId;
  return run;
}
