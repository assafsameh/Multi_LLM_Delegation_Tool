import type { PersistedWorkflowRun, RunStatus } from './records.js';
import { isoAt } from './serialization.js';

export interface RunFilter {
  status?: RunStatus;
  workflowId?: string;
}

/**
 * Durable storage abstraction for workflow runs. Synchronous to match the existing
 * `TaskStore` convention and better-sqlite3 (which is synchronous). A durable SQLite
 * implementation lives in the outer persistence layer; this in-memory one is the
 * default for tests and lightweight execution.
 */
export interface WorkflowRunStore {
  createRun(run: PersistedWorkflowRun): void;
  updateRun(run: PersistedWorkflowRun): void;
  getRun(workflowRunId: string): PersistedWorkflowRun | undefined;
  listRuns(filter?: RunFilter): PersistedWorkflowRun[];
  deleteRun(workflowRunId: string): void;

  /**
   * Atomically acquire an execution lease on an INTERRUPTED run and transition it to
   * `resuming`. Returns the run only if acquisition succeeded (run interrupted AND lease
   * free or expired). Single-host double-resume guard; the SQLite impl enforces atomicity.
   */
  tryAcquireLease(workflowRunId: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined;
  /** Renew a lease held by `ownerId` (extends expiry + heartbeat). No-op/false otherwise. */
  renewLease(workflowRunId: string, ownerId: string, nowMs: number, durationMs: number): boolean;
  /** Clear a lease held by `ownerId`. */
  releaseLease(workflowRunId: string, ownerId: string): void;
}

function clone(run: PersistedWorkflowRun): PersistedWorkflowRun {
  return structuredClone(run);
}

export class InMemoryWorkflowRunStore implements WorkflowRunStore {
  private readonly runs = new Map<string, PersistedWorkflowRun>();

  createRun(run: PersistedWorkflowRun): void {
    this.runs.set(run.workflowRunId, clone(run));
  }

  updateRun(run: PersistedWorkflowRun): void {
    this.runs.set(run.workflowRunId, clone(run));
  }

  getRun(workflowRunId: string): PersistedWorkflowRun | undefined {
    const found = this.runs.get(workflowRunId);
    return found ? clone(found) : undefined;
  }

  listRuns(filter?: RunFilter): PersistedWorkflowRun[] {
    let out = [...this.runs.values()];
    if (filter?.status !== undefined) out = out.filter((r) => r.status === filter.status);
    if (filter?.workflowId !== undefined) out = out.filter((r) => r.workflowId === filter.workflowId);
    return out.map(clone);
  }

  deleteRun(workflowRunId: string): void {
    this.runs.delete(workflowRunId);
  }

  tryAcquireLease(id: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined {
    const run = this.runs.get(id);
    if (!run || run.status !== 'interrupted') return undefined;
    const live = run.lease && Date.parse(run.lease.expiresAt) > nowMs;
    if (live) return undefined;
    const at = isoAt(nowMs);
    run.lease = { ownerId, acquiredAt: at, heartbeatAt: at, expiresAt: isoAt(nowMs + durationMs) };
    run.status = 'resuming';
    run.updatedAt = at;
    return clone(run);
  }

  renewLease(id: string, ownerId: string, nowMs: number, durationMs: number): boolean {
    const run = this.runs.get(id);
    if (!run || run.lease?.ownerId !== ownerId) return false;
    const at = isoAt(nowMs);
    run.lease = { ...run.lease, heartbeatAt: at, expiresAt: isoAt(nowMs + durationMs) };
    run.updatedAt = at;
    return true;
  }

  releaseLease(id: string, ownerId: string): void {
    const run = this.runs.get(id);
    if (!run || run.lease?.ownerId !== ownerId) return;
    delete run.lease;
    run.updatedAt = isoAt();
    this.runs.set(id, run);
  }
}
