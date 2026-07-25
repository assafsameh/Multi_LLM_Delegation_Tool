import { describe, it, expect } from 'vitest';
import { InMemoryTaskStore } from '../../src/core/tasks/task-store.js';
import type { TaskRecord } from '../../src/core/tasks/task-status.js';

function record(id: string): TaskRecord {
  return {
    task: {
      id,
      kind: 'common',
      type: 'review',
      providerId: 'fake',
      objective: 'x',
      context: { objective: 'x' },
      executionMode: 'foreground',
      accessMode: 'read-only',
      timeoutMs: 1000,
    },
    status: 'created',
    createdAt: 0,
  };
}

describe('InMemoryTaskStore', () => {
  it('sets and gets a record by id', () => {
    const store = new InMemoryTaskStore();
    store.set(record('a'));
    expect(store.get('a')?.task.id).toBe('a');
    expect(store.get('missing')).toBeUndefined();
  });

  it('lists all stored records', () => {
    const store = new InMemoryTaskStore();
    store.set(record('a'));
    store.set(record('b'));
    expect(store.list().map((r) => r.task.id).sort()).toEqual(['a', 'b']);
  });
});
