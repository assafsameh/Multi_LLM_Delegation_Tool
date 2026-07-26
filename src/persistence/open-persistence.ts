import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { OrchestratorError } from '../core/errors/orchestrator-error.js';
import {
  InMemoryWorkflowRunStore,
  type WorkflowRunStore,
} from '../core/persistence/workflow-run-store.js';
import { InMemoryTaskStore, type TaskStore } from '../core/tasks/task-store.js';
import { openDatabase } from './sqlite/driver.js';
import { migrate } from './sqlite/migrations.js';
import { SqliteTaskStore } from './sqlite/sqlite-task-store.js';
import { SqliteWorkflowRunStore } from './sqlite/sqlite-workflow-run-store.js';

export interface PersistenceOptions {
  type: 'memory' | 'sqlite';
  sqlite?: { path: string };
}

export interface Persistence {
  taskStore: TaskStore;
  runStore: WorkflowRunStore;
  close(): void;
}

/**
 * Opens the durable persistence backend behind the store abstractions. `memory` is the
 * default for tests and lightweight execution; `sqlite` is durable across host restarts.
 * Validates the store type and the SQLite path (absolute, no traversal, writable dir).
 */
export function openPersistence(options: PersistenceOptions): Persistence {
  if (options.type === 'memory') {
    return { taskStore: new InMemoryTaskStore(), runStore: new InMemoryWorkflowRunStore(), close() {} };
  }
  if (options.type !== 'sqlite') {
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      `Unsupported taskStore.type '${String((options as { type: unknown }).type)}'`,
    );
  }

  const dbPath = options.sqlite?.path;
  if (!dbPath) {
    throw new OrchestratorError('INVALID_CONFIGURATION', 'taskStore.sqlite.path is required');
  }
  assertSafeDbPath(dbPath);

  try {
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = openDatabase(dbPath);
    migrate(db);
    return {
      taskStore: new SqliteTaskStore(db),
      runStore: new SqliteWorkflowRunStore(db),
      close: () => db.close(),
    };
  } catch (e) {
    if (e instanceof OrchestratorError) throw e;
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      `Failed to open SQLite store at '${dbPath}': ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

function assertSafeDbPath(dbPath: string): void {
  if (!path.isAbsolute(dbPath)) {
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      `taskStore.sqlite.path must be absolute: '${dbPath}'`,
    );
  }
  if (dbPath.split(path.sep).includes('..')) {
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      `taskStore.sqlite.path must not contain '..': '${dbPath}'`,
    );
  }
}
