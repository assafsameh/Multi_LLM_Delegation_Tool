import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import { controllableJob } from '../support/jobs.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('TaskManager lifecycle', () => {
  it('submits a task that starts queued/running and completes on finish', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' });
    const rec = tm.submit(c.job);
    expect(['queued', 'running']).toContain(rec.status);
    expect(rec.task.id).toBe('t1');

    await c.started;
    expect(tm.require('t1').status).toBe('running');

    c.finish();
    const done = await tm.waitFor('t1');
    expect(done.status).toBe('completed');
    expect(done.result?.status).toBe('completed');
  });

  it('records queuedAt/startedAt/completedAt timing', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' });
    tm.submit(c.job);
    await c.started;
    c.finish();
    await tm.waitFor('t1');
    const s = tm.status('t1');
    expect(s.queuedAt).toBeTypeOf('number');
    expect(s.startedAt).toBeTypeOf('number');
    expect(s.completedAt).toBeTypeOf('number');
  });

  it('result() returns pending for a running task (never fabricates)', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' });
    tm.submit(c.job);
    await c.started;
    const out = tm.result('t1');
    expect(out.state).toBe('pending');
  });

  it('result() returns the stored normalized result after completion', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' });
    tm.submit(c.job);
    await c.started;
    c.finish();
    await tm.waitFor('t1');
    const out = tm.result('t1');
    expect(out.state).toBe('completed');
    if (out.state === 'completed') expect(out.result.taskId).toBe('t1');
  });

  it('a failed execution is recorded as failed with a typed error', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' });
    tm.submit(c.job);
    await c.started;
    c.fail(new OrchestratorError('PROVIDER_EXECUTION_FAILED', 'boom'));
    const done = await tm.waitFor('t1');
    expect(done.status).toBe('failed');
    const out = tm.result('t1');
    expect(out.state).toBe('failed');
  });

  it('rejects an invalid state transition', () => {
    const tm = new TaskManager();
    const rec = tm.create({
      kind: 'common',
      type: 'review',
      providerId: 'fake',
      objective: 'x',
      context: { objective: 'x' },
      executionMode: 'foreground',
      accessMode: 'read-only',
      timeoutMs: 1000,
    });
    expect(() => tm.transition(rec.task.id, 'completed')).toThrow(OrchestratorError);
  });

  it('status/result/cancel throw TASK_NOT_FOUND for unknown ids', async () => {
    const tm = new TaskManager();
    expect(() => tm.status('nope')).toThrow(OrchestratorError);
    expect(() => tm.result('nope')).toThrow(OrchestratorError);
    await expect(tm.cancel('nope')).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' });
  });
});

// prevent unused import warning if flush is not referenced in a given run
void flush;
