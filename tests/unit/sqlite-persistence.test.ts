import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openPersistence } from '../../src/persistence/open-persistence.js';
import { SCHEMA_VERSION } from '../../src/persistence/sqlite/migrations.js';
import { openDatabase } from '../../src/persistence/sqlite/driver.js';
import { migrate } from '../../src/persistence/sqlite/migrations.js';
import { SqliteWorkflowRunStore } from '../../src/persistence/sqlite/sqlite-workflow-run-store.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import type { TaskRecord } from '../../src/core/tasks/task-status.js';
import type { CommonTask } from '../../src/core/tasks/common-task.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

const dirs: string[] = [];
function tmpDbPath(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'orch-sqlite-'));
  dirs.push(dir);
  return path.join(dir, 'orchestrator.db');
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function taskRecord(id: string, status: TaskRecord['status'], err?: OrchestratorError): TaskRecord {
  const task: CommonTask = {
    kind: 'common', id, type: 'delegate', providerId: 'codex', objective: 'x',
    context: { objective: 'x' }, executionMode: 'foreground', accessMode: 'read-only', timeoutMs: 1000,
  };
  const rec: TaskRecord = { task, status, createdAt: 1000 };
  if (err) rec.error = err;
  return rec;
}

describe('SQLite durable persistence', () => {
  it('persists a workflow run across a reopen (host restart)', () => {
    const dbPath = tmpDbPath();
    const p1 = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    p1.runStore.createRun(makeRun({ workflowRunId: 'r1', status: 'running', steps: [makeStep()] }));
    p1.close();

    const p2 = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    const got = p2.runStore.getRun('r1');
    expect(got?.status).toBe('running');
    expect(got?.steps).toHaveLength(1);
    p2.close();
  });

  it('initializes a fresh database at the current schema version', () => {
    const dbPath = tmpDbPath();
    const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    p.close();
    const db = openDatabase(dbPath);
    const row = db.prepare('SELECT version FROM schema_meta LIMIT 1').get() as { version: number };
    expect(row.version).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('fails safely when the database schema is newer than supported', () => {
    const dbPath = tmpDbPath();
    openPersistence({ type: 'sqlite', sqlite: { path: dbPath } }).close();
    const db = openDatabase(dbPath);
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION + 99);
    db.close();
    expect(() => openPersistence({ type: 'sqlite', sqlite: { path: dbPath } })).toThrow(
      OrchestratorError,
    );
  });

  it('redacts secrets before they reach disk (redaction-at-rest)', () => {
    const dbPath = tmpDbPath();
    const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    p.runStore.createRun(
      makeRun({
        workflowRunId: 'r1',
        input: { objective: 'deploy', API_KEY: 'sk-abcdef0123456789ABCD' },
      }),
    );
    p.close();
    const dir = path.dirname(dbPath);
    const files = readdirSync(dir);
    const rawBytes = files.map((f) => readFileSync(path.join(dir, f)).toString('latin1')).join('');
    const utf8 = files.map((f) => readFileSync(path.join(dir, f)).toString('utf8')).join('');
    expect(rawBytes).not.toContain('sk-abcdef0123456789ABCD');
    expect(utf8).toContain('«redacted:secret»');
  });

  it('persists tasks and reconstructs OrchestratorError across reopen', () => {
    const dbPath = tmpDbPath();
    const p1 = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    p1.taskStore.set(taskRecord('t1', 'running'));
    p1.taskStore.set(taskRecord('t2', 'failed', new OrchestratorError('TASK_FAILED', 'boom')));
    p1.close();

    const p2 = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    expect(p2.taskStore.list().map((r) => r.task.id).sort()).toEqual(['t1', 't2']);
    const t2 = p2.taskStore.get('t2')!;
    expect(t2.status).toBe('failed');
    expect(t2.error).toBeInstanceOf(OrchestratorError);
    expect(t2.error!.code).toBe('TASK_FAILED');
    p2.close();
  });

  it('rejects a path-traversal database path', () => {
    expect(() =>
      openPersistence({ type: 'sqlite', sqlite: { path: '../../etc/orchestrator.db' } }),
    ).toThrow(OrchestratorError);
  });

  it('uses in-memory stores when type is memory', () => {
    const p = openPersistence({ type: 'memory' });
    p.runStore.createRun(makeRun({ workflowRunId: 'r1' }));
    expect(p.runStore.getRun('r1')).toBeDefined();
    p.close();
  });
});

describe('SqliteWorkflowRunStore leases (atomic)', () => {
  it('acquires exactly once under contention and reclaims after expiry', () => {
    const dbPath = tmpDbPath();
    const db = openDatabase(dbPath);
    migrate(db);
    const store = new SqliteWorkflowRunStore(db);
    store.createRun(makeRun({ workflowRunId: 'r', status: 'interrupted' }));

    const first = store.tryAcquireLease('r', 'A', 1000, 60_000);
    const second = store.tryAcquireLease('r', 'B', 1000, 60_000);
    expect(first).toBeDefined();
    expect(second).toBeUndefined();
    // renew by owner, reject non-owner
    expect(store.renewLease('r', 'A', 1100, 60_000)).toBe(true);
    expect(store.renewLease('r', 'B', 1100, 60_000)).toBe(false);
    // expiry -> put back to interrupted (as recovery would) and reclaim
    // Use time past the renewed expiry (1100 + 60_000 = 61100, so 61101 > expiry).
    const run = store.getRun('r')!; run.status = 'interrupted'; store.updateRun(run);
    expect(store.tryAcquireLease('r', 'B', 1100 + 60_001, 60_000)).toBeDefined();
    store.releaseLease('r', 'B');
    expect(store.getRun('r')!.lease).toBeUndefined();

    db.close();
  });
});
