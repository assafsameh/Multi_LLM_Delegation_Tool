import { createRequire } from 'node:module';

/**
 * Minimal structural handle over the (CommonJS) better-sqlite3 driver. Defining our own
 * interface avoids fighting `verbatimModuleSyntax`/`export =` interop and keeps the surface
 * to exactly what the persistence layer uses. better-sqlite3 is synchronous, which is why
 * the whole persistence layer can stay synchronous (matching the existing TaskStore).
 */
export interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  pragma(source: string): unknown;
  transaction<T extends (...args: never[]) => unknown>(fn: T): T;
  close(): void;
}

type DatabaseCtor = new (path: string) => SqliteDatabase;

const requireCjs = createRequire(import.meta.url);

/** Opens (or creates) a SQLite database with WAL journaling and FK enforcement. */
export function openDatabase(dbPath: string): SqliteDatabase {
  const Database = requireCjs('better-sqlite3') as DatabaseCtor;
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}
