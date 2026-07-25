import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { controllableJob } from '../support/jobs.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('TaskManager cancellation', () => {
  it('cancels a queued task before it executes', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const running = controllableJob({ id: 'r' });
    const queued = controllableJob({ id: 'q' });
    tm.submit(running.job);
    tm.submit(queued.job); // capacity 1 → this one queues
    expect(tm.require('q').status).toBe('queued');

    const outcome = await tm.cancel('q');
    expect(outcome.outcome).toBe('accepted');
    expect(tm.require('q').status).toBe('cancelled');
    expect(queued.invoked()).toBe(false);
  });

  it('delegates cancellation of a running task to the provider when supported', async () => {
    const tm = new TaskManager();
    const c = controllableJob({
      id: 't1',
      cancel: async () => ({ outcome: 'accepted' as const }),
    });
    tm.submit(c.job);
    await c.started;
    const outcome = await tm.cancel('t1');
    expect(outcome.outcome).toBe('accepted');
    expect(tm.require('t1').status).toBe('cancelled');
  });

  it('reports unsupported cancellation for a running task with no provider support', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1' }); // no cancel fn
    tm.submit(c.job);
    await c.started;
    const outcome = await tm.cancel('t1');
    expect(outcome.outcome).toBe('unsupported');
    expect(tm.require('t1').status).toBe('running'); // still running; not falsely cancelled
  });

  it('ignores a late completion after cancellation', async () => {
    const tm = new TaskManager();
    const c = controllableJob({
      id: 't1',
      cancel: async () => ({ outcome: 'accepted' as const }),
    });
    tm.submit(c.job);
    await c.started;
    await tm.cancel('t1');
    expect(tm.require('t1').status).toBe('cancelled');

    c.finish(); // provider finishes late
    await flush();
    expect(tm.require('t1').status).toBe('cancelled'); // not overwritten
  });

  it('frees the concurrency slot when a running task is cancelled', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const a = controllableJob({ id: 'a', cancel: async () => ({ outcome: 'accepted' as const }) });
    const b = controllableJob({ id: 'b' });
    tm.submit(a.job);
    tm.submit(b.job);
    await a.started;
    expect(tm.require('b').status).toBe('queued');

    await tm.cancel('a');
    await flush();
    expect(tm.require('b').status).toBe('running'); // slot freed, b pumped
  });
});
