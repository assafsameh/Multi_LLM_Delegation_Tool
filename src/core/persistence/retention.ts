import { TERMINAL_RUN_STATUSES, type PersistedWorkflowRun } from './records.js';
import type { WorkflowRunStore } from './workflow-run-store.js';

export interface RetentionPolicy {
  maxCompletedAgeDays?: number | undefined;
  maxRecords?: number | undefined;
}

const DAY_MS = 86_400_000;

function ageMs(run: PersistedWorkflowRun, now: number): number {
  return now - Date.parse(run.completedAt ?? run.updatedAt ?? run.createdAt);
}

/**
 * Selects terminal historical runs eligible for deletion. Never deletes running/created/
 * interrupted records, nor a run referenced by an active retry lineage (an interrupted or
 * in-flight retry pointing at it). Returns ids oldest-first.
 */
export function selectForRetention(
  runs: PersistedWorkflowRun[],
  policy: RetentionPolicy,
  now: number,
): string[] {
  // Protect any run that an active (non-terminal / interrupted) retry still references.
  const protectedIds = new Set<string>();
  for (const r of runs) {
    const active = r.status === 'interrupted' || !TERMINAL_RUN_STATUSES.has(r.status);
    if (active && r.retryOfWorkflowRunId) protectedIds.add(r.retryOfWorkflowRunId);
  }

  const candidates = runs
    .filter((r) => TERMINAL_RUN_STATUSES.has(r.status) && !protectedIds.has(r.workflowRunId))
    .sort((a, b) => ageMs(b, now) - ageMs(a, now)); // oldest first

  const doomed = new Set<string>();

  if (policy.maxCompletedAgeDays !== undefined) {
    const maxAge = policy.maxCompletedAgeDays * DAY_MS;
    for (const r of candidates) {
      if (ageMs(r, now) > maxAge) doomed.add(r.workflowRunId);
    }
  }

  if (policy.maxRecords !== undefined && runs.length > policy.maxRecords) {
    let over = runs.length - policy.maxRecords;
    for (const r of candidates) {
      if (over <= 0) break;
      if (!doomed.has(r.workflowRunId)) {
        doomed.add(r.workflowRunId);
        over -= 1;
      } else {
        over -= 1; // already counted toward the reduction
      }
    }
  }

  // Preserve oldest-first order from candidates.
  return candidates.map((r) => r.workflowRunId).filter((id) => doomed.has(id));
}

/** Applies the retention policy to a store, deleting selected runs. Returns deleted ids. */
export function runRetention(
  store: WorkflowRunStore,
  policy: RetentionPolicy,
  now: number = Date.now(),
): string[] {
  const doomed = selectForRetention(store.listRuns(), policy, now);
  for (const id of doomed) store.deleteRun(id);
  return doomed;
}
