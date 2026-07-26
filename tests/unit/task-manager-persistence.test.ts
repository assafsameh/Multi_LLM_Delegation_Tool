import { describe, it, expect } from 'vitest';
import { TaskManager, type TaskJob } from '../../src/core/tasks/task-manager.js';
import type { TaskStore } from '../../src/core/tasks/task-store.js';
import type { TaskRecord } from '../../src/core/tasks/task-status.js';
import type { CommonTask } from '../../src/core/tasks/common-task.js';
import type { OrchestratorResult } from '../../src/core/results/result.js';

/** Records the status observed at every set() so we can assert transitions are persisted. */
class RecordingStore implements TaskStore {
  readonly seen: string[] = [];
  private readonly records = new Map<string, TaskRecord>();
  set(record: TaskRecord): void {
    this.seen.push(record.status);
    this.records.set(record.task.id, structuredClone({ ...record, error: undefined }));
  }
  get(id: string): TaskRecord | undefined {
    return this.records.get(id);
  }
  list(): TaskRecord[] {
    return [...this.records.values()];
  }
}

function job(id: string, result: OrchestratorResult): TaskJob {
  const task: CommonTask = {
    kind: 'common', id, type: 'consult', providerId: 'p', objective: 'x',
    context: { objective: 'x' }, executionMode: 'foreground', accessMode: 'read-only', timeoutMs: 1000,
  };
  return { task, timeoutMs: 1000, execute: () => Promise.resolve(result) };
}

describe('TaskManager durable write-through', () => {
  it('persists every lifecycle transition to the store (including the terminal status)', async () => {
    const store = new RecordingStore();
    const tm = new TaskManager({ store });
    const result: OrchestratorResult = {
      taskId: 't1', provider: 'p', capabilityType: 'common', capabilityId: 'consult', status: 'completed',
    };
    tm.submit(job('t1', result));
    await tm.waitFor('t1');
    // The store must have observed the terminal transition, not just 'created'.
    expect(store.seen).toContain('completed');
    expect(store.seen).toContain('running');
  });
});
