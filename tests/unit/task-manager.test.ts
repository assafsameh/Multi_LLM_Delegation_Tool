import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import type { CommonTask } from '../../src/core/tasks/common-task.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function commonTaskSpec(): Omit<CommonTask, 'id'> {
  return {
    kind: 'common',
    type: 'review',
    providerId: 'fake',
    objective: 'review it',
    context: { objective: 'review it' },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

describe('TaskManager (foundation)', () => {
  it('creates a record with a unique id and initial status "created"', () => {
    const tm = new TaskManager();
    const a = tm.create(commonTaskSpec());
    const b = tm.create(commonTaskSpec());
    expect(a.status).toBe('created');
    expect(a.task.id).toBeTruthy();
    expect(a.task.id).not.toBe(b.task.id);
  });

  it('retrieves a record by id and returns undefined for unknown ids', () => {
    const tm = new TaskManager();
    const rec = tm.create(commonTaskSpec());
    expect(tm.get(rec.task.id)?.task.id).toBe(rec.task.id);
    expect(tm.get('missing')).toBeUndefined();
  });

  it('require() throws TASK_NOT_FOUND for unknown/expired ids', () => {
    const tm = new TaskManager();
    try {
      tm.require('gone');
      throw new Error('should throw');
    } catch (e) {
      expect((e as OrchestratorError).code).toBe('TASK_NOT_FOUND');
    }
  });

  it('transitions through the deterministic lifecycle and records timing', () => {
    const tm = new TaskManager();
    const rec = tm.create(commonTaskSpec());
    tm.transition(rec.task.id, 'validated');
    tm.transition(rec.task.id, 'queued');
    tm.transition(rec.task.id, 'running');
    expect(tm.require(rec.task.id).status).toBe('running');
    expect(tm.require(rec.task.id).startedAt).toBeTypeOf('number');
    tm.transition(rec.task.id, 'completed');
    expect(tm.require(rec.task.id).endedAt).toBeTypeOf('number');
  });
});
