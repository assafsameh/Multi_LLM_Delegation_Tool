import type { TaskRecord } from './task-status.js';

/**
 * Storage abstraction for task records. V1 ships only an in-memory, session-scoped
 * implementation (FR-035); a durable store can be added later without touching the
 * TaskManager or engines.
 */
export interface TaskStore {
  set(record: TaskRecord): void;
  get(id: string): TaskRecord | undefined;
  list(): TaskRecord[];
}

export class InMemoryTaskStore implements TaskStore {
  private readonly records = new Map<string, TaskRecord>();

  set(record: TaskRecord): void {
    this.records.set(record.task.id, record);
  }

  get(id: string): TaskRecord | undefined {
    return this.records.get(id);
  }

  list(): TaskRecord[] {
    return [...this.records.values()];
  }
}
