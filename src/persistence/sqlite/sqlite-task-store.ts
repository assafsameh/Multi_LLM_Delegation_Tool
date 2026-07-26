import { OrchestratorError, type OrchestratorErrorJSON } from '../../core/errors/orchestrator-error.js';
import { redactForStorage } from '../../core/persistence/serialization.js';
import type { TaskStore } from '../../core/tasks/task-store.js';
import type { TaskRecord } from '../../core/tasks/task-status.js';
import type { SqliteDatabase } from './driver.js';

interface SerializedTask extends Omit<TaskRecord, 'error'> {
  error?: OrchestratorErrorJSON;
}

/**
 * Durable task store implementing the existing synchronous `TaskStore`. Writes through to
 * SQLite (redaction-at-rest) while keeping an in-memory cache so the live TaskManager's
 * mutate-in-place record references stay valid within a session. On open it loads existing
 * rows so a restarted host can inspect and recover prior tasks.
 */
export class SqliteTaskStore implements TaskStore {
  private readonly cache = new Map<string, TaskRecord>();

  constructor(private readonly db: SqliteDatabase) {
    const rows = this.db.prepare('SELECT data FROM tasks').all() as { data: string }[];
    for (const row of rows) {
      const record = deserialize(JSON.parse(row.data) as SerializedTask);
      this.cache.set(record.task.id, record);
    }
  }

  set(record: TaskRecord): void {
    this.cache.set(record.task.id, record);
    const safe = redactForStorage(serialize(record));
    this.db
      .prepare(
        `INSERT INTO tasks (task_id, workflow_run_id, status, provider, created_at, data)
         VALUES (@taskId, @runId, @status, @provider, @createdAt, @data)
         ON CONFLICT(task_id) DO UPDATE SET
           workflow_run_id=@runId, status=@status, data=@data`,
      )
      .run({
        taskId: record.task.id,
        runId: record.workflowRunId ?? null,
        status: record.status,
        provider: record.task.providerId,
        createdAt: record.createdAt,
        data: JSON.stringify(safe),
      });
  }

  get(id: string): TaskRecord | undefined {
    return this.cache.get(id);
  }

  list(): TaskRecord[] {
    return [...this.cache.values()];
  }
}

function serialize(record: TaskRecord): SerializedTask {
  const { error, ...rest } = record;
  return { ...rest, ...(error ? { error: error.toJSON() } : {}) };
}

function deserialize(s: SerializedTask): TaskRecord {
  const { error, ...rest } = s;
  const record = rest as TaskRecord;
  if (error) record.error = new OrchestratorError(error.code, error.message, error.details);
  return record;
}
