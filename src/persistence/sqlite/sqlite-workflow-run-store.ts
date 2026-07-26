import type { PersistedWorkflowRun } from '../../core/persistence/records.js';
import { redactForStorage, isoAt } from '../../core/persistence/serialization.js';
import type { RunFilter, WorkflowRunStore } from '../../core/persistence/workflow-run-store.js';
import type { RunLease } from '../../core/workflows/resume/resume-types.js';
import type { SqliteDatabase } from './driver.js';

/**
 * Durable workflow-run store. Each run is one atomic row (queryable columns + a redacted
 * JSON blob holding steps/outputs/evidence/opaque provider-session metadata). Redaction is
 * applied BEFORE the write so secrets never reach disk.
 */
export class SqliteWorkflowRunStore implements WorkflowRunStore {
  constructor(private readonly db: SqliteDatabase) {}

  createRun(run: PersistedWorkflowRun): void {
    this.upsert(run);
  }

  updateRun(run: PersistedWorkflowRun): void {
    this.upsert(run);
  }

  private upsert(run: PersistedWorkflowRun): void {
    const safe = redactForStorage(run);
    this.db
      .prepare(
        `INSERT INTO workflow_runs (workflow_run_id, workflow_id, status, retry_of, created_at, updated_at, data, lease_owner, lease_expires_at, resume_attempt)
         VALUES (@id, @workflowId, @status, @retryOf, @createdAt, @updatedAt, @data, @leaseOwner, @leaseExpiresAt, @resumeAttempt)
         ON CONFLICT(workflow_run_id) DO UPDATE SET
           workflow_id=@workflowId, status=@status, retry_of=@retryOf,
           updated_at=@updatedAt, data=@data,
           lease_owner=@leaseOwner, lease_expires_at=@leaseExpiresAt, resume_attempt=@resumeAttempt`,
      )
      .run({
        id: safe.workflowRunId,
        workflowId: safe.workflowId,
        status: safe.status,
        retryOf: safe.retryOfWorkflowRunId ?? null,
        createdAt: safe.createdAt,
        updatedAt: safe.updatedAt,
        data: JSON.stringify(safe),
        leaseOwner: safe.lease?.ownerId ?? null,
        leaseExpiresAt: safe.lease?.expiresAt ?? null,
        resumeAttempt: safe.resumeAttempt ?? 0,
      });
  }

  getRun(workflowRunId: string): PersistedWorkflowRun | undefined {
    const row = this.db
      .prepare('SELECT data FROM workflow_runs WHERE workflow_run_id = ?')
      .get(workflowRunId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as PersistedWorkflowRun) : undefined;
  }

  listRuns(filter?: RunFilter): PersistedWorkflowRun[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.status !== undefined) (clauses.push('status = ?'), params.push(filter.status));
    if (filter?.workflowId !== undefined) (clauses.push('workflow_id = ?'), params.push(filter.workflowId));
    const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT data FROM workflow_runs${where} ORDER BY created_at ASC`)
      .all(...params) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as PersistedWorkflowRun);
  }

  deleteRun(workflowRunId: string): void {
    this.db.prepare('DELETE FROM workflow_runs WHERE workflow_run_id = ?').run(workflowRunId);
  }

  tryAcquireLease(id: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined {
    const at = isoAt(nowMs);
    const expiresAt = isoAt(nowMs + durationMs);
    const nowIso = isoAt(nowMs);
    const acquire = this.db.transaction(() => {
      // Atomic: only when interrupted AND (no lease OR expired).
      const res = this.db
        .prepare(
          `UPDATE workflow_runs SET status='resuming', lease_owner=@owner, lease_expires_at=@expiresAt, updated_at=@at
             WHERE workflow_run_id=@id AND status='interrupted'
               AND (lease_owner IS NULL OR lease_expires_at < @now)`,
        )
        .run({ id, owner: ownerId, expiresAt, at, now: nowIso });
      if (res.changes !== 1) return undefined;
      // Reflect the lease + status inside the JSON blob too (source of truth for full object).
      const run = this.getRun(id)!;
      const lease: RunLease = { ownerId, acquiredAt: at, heartbeatAt: at, expiresAt };
      const updated: PersistedWorkflowRun = { ...run, status: 'resuming', lease, updatedAt: at };
      this.upsert(updated);
      return updated;
    });
    return acquire();
  }

  renewLease(id: string, ownerId: string, nowMs: number, durationMs: number): boolean {
    const at = isoAt(nowMs);
    const expiresAt = isoAt(nowMs + durationMs);
    const renew = this.db.transaction(() => {
      // Atomic: only update columns when lease_owner matches — SQL enforces the owner guard.
      const res = this.db
        .prepare(
          `UPDATE workflow_runs SET lease_expires_at=@expiresAt, updated_at=@at
             WHERE workflow_run_id=@id AND lease_owner=@owner`,
        )
        .run({ id, owner: ownerId, expiresAt, at });
      if (res.changes !== 1) return false;
      // Keep the JSON blob's lease fields consistent with the updated columns.
      const run = this.getRun(id)!;
      const updated: PersistedWorkflowRun = {
        ...run,
        lease: { ...run.lease!, heartbeatAt: at, expiresAt },
        updatedAt: at,
      };
      this.upsert(updated);
      return true;
    });
    return renew() as boolean;
  }

  releaseLease(id: string, ownerId: string): void {
    const release = this.db.transaction(() => {
      // Atomic: only clear columns when lease_owner matches — SQL enforces the owner guard.
      const res = this.db
        .prepare(
          `UPDATE workflow_runs SET lease_owner=NULL, lease_expires_at=NULL, updated_at=@at
             WHERE workflow_run_id=@id AND lease_owner=@owner`,
        )
        .run({ id, owner: ownerId, at: isoAt() });
      if (res.changes !== 1) return;
      // Keep the JSON blob consistent: drop the lease key and update timestamps.
      const run = this.getRun(id)!;
      const { lease: _drop, ...rest } = run;
      this.upsert({ ...rest, updatedAt: isoAt() } as PersistedWorkflowRun);
    });
    release();
  }
}
