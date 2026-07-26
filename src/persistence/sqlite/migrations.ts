import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import type { SqliteDatabase } from './driver.js';

/** Current durable-schema version. Bump + add a migration step when the schema changes. */
export const SCHEMA_VERSION = 2;

/**
 * A run is stored as one row: queryable columns plus a full redacted-JSON `data` blob
 * (steps, outputs, evidence, and opaque provider-session metadata live inside `data`).
 * One-row-per-run means every run/step/output transition is a single atomic write — a
 * crash can never leave contradictory durable records. Tasks are stored the same way.
 */
const V1 = `
CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS workflow_runs (
  workflow_run_id TEXT PRIMARY KEY,
  workflow_id     TEXT NOT NULL,
  status          TEXT NOT NULL,
  retry_of        TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  data            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_status ON workflow_runs (status);
CREATE INDEX IF NOT EXISTS idx_runs_workflow ON workflow_runs (workflow_id);
CREATE TABLE IF NOT EXISTS tasks (
  task_id         TEXT PRIMARY KEY,
  workflow_run_id TEXT,
  status          TEXT NOT NULL,
  provider        TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  data            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status);
`;

/** V2: add queryable/atomic execution-lease columns (Safe Mid-Workflow Resume V1). The full
 * lease object still lives in the `data` blob; these columns make lease acquisition a single
 * atomic conditional UPDATE and make resume attempts queryable. */
const V2 = `
ALTER TABLE workflow_runs ADD COLUMN lease_owner TEXT;
ALTER TABLE workflow_runs ADD COLUMN lease_expires_at TEXT;
ALTER TABLE workflow_runs ADD COLUMN resume_attempt INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_runs_lease ON workflow_runs (lease_owner);
`;

/**
 * Initializes or migrates the schema transactionally. Fails safely (never drops data) when
 * the on-disk schema is newer than this build supports.
 */
export function migrate(db: SqliteDatabase): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_meta LIMIT 1').get() as
    | { version: number }
    | undefined;
  const current = row?.version ?? 0;

  if (current > SCHEMA_VERSION) {
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      `Durable store schema version ${current} is newer than supported (${SCHEMA_VERSION}); refusing to open`,
    );
  }
  if (current === SCHEMA_VERSION) return;

  const apply = db.transaction(() => {
    if (current === 0) {
      db.exec(V1);
      db.exec(V2);
      db.prepare('INSERT INTO schema_meta (version) VALUES (?)').run(SCHEMA_VERSION);
      return;
    }
    if (current === 1) {
      db.exec(V2);
      db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION);
    }
  });
  apply();
}
