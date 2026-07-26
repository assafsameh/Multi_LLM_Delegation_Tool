import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/persistence/sqlite/driver.js';
import { migrate, SCHEMA_VERSION } from '../../src/persistence/sqlite/migrations.js';

const dirs: string[] = [];
function tmp() { const d = mkdtempSync(path.join(tmpdir(), 'orch-mig-')); dirs.push(d); return path.join(d, 'o.db'); }
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

/** Builds a genuine schema-version-1 database (the pre-resume schema). */
function seedV1(dbPath: string): void {
  const db = openDatabase(dbPath);
  db.exec(`
    CREATE TABLE schema_meta (version INTEGER NOT NULL);
    CREATE TABLE workflow_runs (
      workflow_run_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, status TEXT NOT NULL,
      retry_of TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE tasks (task_id TEXT PRIMARY KEY, workflow_run_id TEXT, status TEXT NOT NULL,
      provider TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL);
  `);
  db.prepare('INSERT INTO schema_meta (version) VALUES (1)').run();
  db.prepare('INSERT INTO workflow_runs VALUES (?,?,?,?,?,?,?)')
    .run('old', 'rescue', 'interrupted', null, 't', 't', JSON.stringify({ workflowRunId: 'old', workflowId: 'rescue', status: 'interrupted', input: {}, steps: [], attempt: 1, createdAt: 't', updatedAt: 't' }));
  db.close();
}

describe('schema migration v1 -> v2', () => {
  it('SCHEMA_VERSION is 2', () => { expect(SCHEMA_VERSION).toBe(2); });

  it('migrates a real v1 database without data loss and adds lease columns', () => {
    const dbPath = tmp();
    seedV1(dbPath);
    const db = openDatabase(dbPath);
    migrate(db);
    expect((db.prepare('SELECT version FROM schema_meta').get() as { version: number }).version).toBe(2);
    const cols = (db.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('lease_owner');
    expect(cols).toContain('lease_expires_at');
    expect(cols).toContain('resume_attempt');
    // existing row preserved:
    expect((db.prepare('SELECT workflow_id FROM workflow_runs WHERE workflow_run_id=?').get('old') as { workflow_id: string }).workflow_id).toBe('rescue');
    db.close();
  });

  it('a fresh database initializes directly at v2 with lease columns', () => {
    const db = openDatabase(tmp());
    migrate(db);
    const cols = (db.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('lease_owner');
    db.close();
  });

  it('refuses to open a newer-than-supported schema', () => {
    const dbPath = tmp();
    const db = openDatabase(dbPath);
    db.exec('CREATE TABLE schema_meta (version INTEGER NOT NULL)');
    db.prepare('INSERT INTO schema_meta (version) VALUES (99)').run();
    expect(() => migrate(db)).toThrowError(/newer than supported/);
    db.close();
  });
});
