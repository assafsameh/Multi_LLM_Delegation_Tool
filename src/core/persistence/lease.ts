import type { WorkflowRunStore } from './workflow-run-store.js';
import type { RunLease } from '../workflows/resume/resume-types.js';

/** Local lease defaults (single-host guard). */
export const LEASE_DURATION_MS = 60_000;
export const HEARTBEAT_INTERVAL_MS = 20_000;

export interface LeaseManagerOptions {
  now?: () => number;
  durationMs?: number;
}

/** Thin manager over the store's atomic lease primitives. */
export class LeaseManager {
  private readonly now: () => number;
  private readonly durationMs: number;

  constructor(private readonly store: WorkflowRunStore, opts: LeaseManagerOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.durationMs = opts.durationMs ?? LEASE_DURATION_MS;
  }

  /** Returns the run's lease (run is now `resuming`) or undefined if it could not be acquired. */
  acquire(workflowRunId: string, ownerId: string): RunLease | undefined {
    const run = this.store.tryAcquireLease(workflowRunId, ownerId, this.now(), this.durationMs);
    return run?.lease;
  }

  renew(workflowRunId: string, ownerId: string): boolean {
    return this.store.renewLease(workflowRunId, ownerId, this.now(), this.durationMs);
  }

  release(workflowRunId: string, ownerId: string): void {
    this.store.releaseLease(workflowRunId, ownerId);
  }

  currentLease(workflowRunId: string): RunLease | undefined {
    return this.store.getRun(workflowRunId)?.lease;
  }
}
