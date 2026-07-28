import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { controllableJob } from '../support/jobs.js';

/**
 * T074 — Concurrency + timeout edge cases and provider-specific limits.
 *
 * Covers the *interactions* between the concurrency pool, timeouts, and cancellation
 * (beyond the happy-path cases in concurrency.test.ts / timeouts.test.ts): a freed slot
 * pumps the next queued task regardless of *how* the slot freed, and a task's timeout
 * budget only counts down once it is actually running.
 */

const flush = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const countBy = (tm: TaskManager, status: string) =>
  tm.list().filter((r) => r.status === status).length;

describe('TaskManager — timeout × concurrency interactions', () => {
  it('a timed-out task frees its slot so the next queued task starts', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const a = controllableJob({ id: 'a', timeoutMs: 10 }); // will time out
    const b = controllableJob({ id: 'b', timeoutMs: 1000 });
    tm.submit(a.job);
    tm.submit(b.job);
    expect(tm.require('a').status).toBe('running');
    expect(tm.require('b').status).toBe('queued');

    await tm.waitFor('a');
    expect(tm.require('a').status).toBe('timed_out');
    await flush();
    expect(tm.require('b').status).toBe('running'); // slot freed by the timeout
  });

  it('a queued task does not consume its timeout budget while waiting', async () => {
    // The timer starts on start(), not on submit(): a task stuck behind a full pool
    // must not "time out in the queue". This prevents false TASK_TIMED_OUT on backlog.
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const blocker = controllableJob({ id: 'blocker', timeoutMs: 10_000 }); // holds the only slot
    const waiter = controllableJob({ id: 'waiter', timeoutMs: 10 }); // tiny budget, but queued
    tm.submit(blocker.job);
    tm.submit(waiter.job);

    await wait(30); // >> waiter's 10ms budget
    expect(tm.require('waiter').status).toBe('queued'); // NOT timed_out — never started

    blocker.finish();
    await flush();
    expect(tm.require('waiter').status).toBe('running'); // now its budget begins
    await tm.waitFor('waiter');
    expect(tm.require('waiter').status).toBe('timed_out');
  });

  it('never runs more than the global limit even as slots churn', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 2 } });
    const jobs = ['a', 'b', 'c', 'd'].map((id) => controllableJob({ id }));
    jobs.forEach((j) => tm.submit(j.job));
    expect(countBy(tm, 'running')).toBe(2);

    jobs[0]!.finish();
    await flush();
    expect(countBy(tm, 'running')).toBe(2); // one freed, exactly one promoted — never 3
    expect(tm.require('a').status).toBe('completed');
  });
});

describe('TaskManager — cancellation frees capacity', () => {
  it('cancelling a running (cancellable) task lets the next queued task start', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const a = controllableJob({ id: 'a', cancel: async () => ({ outcome: 'accepted' }) });
    const b = controllableJob({ id: 'b' });
    tm.submit(a.job);
    tm.submit(b.job);
    expect(tm.require('b').status).toBe('queued');

    const outcome = await tm.cancel('a');
    expect(outcome.outcome).toBe('accepted');
    expect(tm.require('a').status).toBe('cancelled');
    await flush();
    expect(tm.require('b').status).toBe('running');
  });

  it('cancelling a queued task removes it from the queue without starting it', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 1 } });
    const a = controllableJob({ id: 'a' });
    const b = controllableJob({ id: 'b' });
    tm.submit(a.job);
    tm.submit(b.job);

    const outcome = await tm.cancel('b');
    expect(outcome.outcome).toBe('accepted');
    expect(tm.require('b').status).toBe('cancelled');
    expect(b.invoked()).toBe(false); // never executed
  });
});

describe('TaskManager — provider-specific concurrency limits', () => {
  it('does not head-of-line block: a different provider runs past a provider-capped queue', () => {
    // p is capped at 1; p2 waits, but q1 (different provider) must not be blocked behind it.
    const tm = new TaskManager({ config: { maxConcurrent: 4, providerLimits: { p: 1 } } });
    const p1 = controllableJob({ id: 'p1', providerId: 'p' });
    const p2 = controllableJob({ id: 'p2', providerId: 'p' });
    const q1 = controllableJob({ id: 'q1', providerId: 'q' });
    [p1, p2, q1].forEach((j) => tm.submit(j.job));

    expect(tm.require('p1').status).toBe('running');
    expect(tm.require('q1').status).toBe('running'); // jumped ahead of p2
    expect(tm.require('p2').status).toBe('queued'); // p is full
  });

  it('promotes a provider-capped task only once a same-provider slot frees', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 4, providerLimits: { p: 2 } } });
    const jobs = ['p1', 'p2', 'p3'].map((id) => controllableJob({ id, providerId: 'p' }));
    jobs.forEach((j) => tm.submit(j.job));
    expect(countBy(tm, 'running')).toBe(2);
    expect(tm.require('p3').status).toBe('queued');

    jobs[0]!.finish();
    await flush();
    expect(tm.require('p3').status).toBe('running');
  });
});
