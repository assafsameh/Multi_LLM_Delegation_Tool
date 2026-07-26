import type { PersistedWorkflowRun } from '../../core/persistence/records.js';
import { redactForStorage } from '../../core/persistence/serialization.js';
import type { RunFilter, WorkflowRunStore } from '../../core/persistence/workflow-run-store.js';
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
        `INSERT INTO workflow_runs (workflow_run_id, workflow_id, status, retry_of, created_at, updated_at, data)
         VALUES (@id, @workflowId, @status, @retryOf, @createdAt, @updatedAt, @data)
         ON CONFLICT(workflow_run_id) DO UPDATE SET
           workflow_id=@workflowId, status=@status, retry_of=@retryOf,
           updated_at=@updatedAt, data=@data`,
      )
      .run({
        id: safe.workflowRunId,
        workflowId: safe.workflowId,
        status: safe.status,
        retryOf: safe.retryOfWorkflowRunId ?? null,
        createdAt: safe.createdAt,
        updatedAt: safe.updatedAt,
        data: JSON.stringify(safe),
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

  tryAcquireLease(_id: string, _ownerId: string, _nowMs: number, _durationMs: number): import('../../core/persistence/records.js').PersistedWorkflowRun | undefined {
    throw new Error('tryAcquireLease: not yet implemented — will be added in Task 2.3');
  }

  renewLease(_id: string, _ownerId: string, _nowMs: number, _durationMs: number): boolean {
    throw new Error('renewLease: not yet implemented — will be added in Task 2.3');
  }

  releaseLease(_id: string, _ownerId: string): void {
    throw new Error('releaseLease: not yet implemented — will be added in Task 2.3');
  }
}
