import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { controllableJob } from '../support/jobs.js';

describe('TaskManager timeouts', () => {
  it('marks a task TASK_TIMED_OUT when its budget elapses', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1', timeoutMs: 10 });
    tm.submit(c.job);
    const done = await tm.waitFor('t1');
    expect(done.status).toBe('timed_out');
    const out = tm.result('t1');
    expect(out.state).toBe('timed_out');
    if (out.state === 'timed_out') expect(out.error.code).toBe('TASK_TIMED_OUT');
  });

  it('signals abort on timeout but does not claim process termination', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1', timeoutMs: 10 });
    tm.submit(c.job);
    await tm.waitFor('t1');
    expect(c.aborted()).toBe(true); // orchestrator stopped waiting / signalled
    const s = tm.status('t1');
    // truthful: we mark timed_out, we do not assert the provider process ended
    expect(s.status).toBe('timed_out');
  });

  it('ignores a late completion after timeout (no terminal overwrite)', async () => {
    const tm = new TaskManager();
    const c = controllableJob({ id: 't1', timeoutMs: 10 });
    tm.submit(c.job);
    await tm.waitFor('t1');
    expect(tm.require('t1').status).toBe('timed_out');

    c.finish(); // provider finishes late
    await new Promise((r) => setTimeout(r, 5));
    expect(tm.require('t1').status).toBe('timed_out'); // still timed_out, not completed
  });
});
