import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { controllableJob } from '../support/jobs.js';

const flush = () => new Promise((r) => setTimeout(r, 0));
const countBy = (tm: TaskManager, status: string) =>
  tm.list().filter((r) => r.status === status).length;

describe('TaskManager concurrency', () => {
  it('enforces the global concurrency limit (default 4) and queues the rest', () => {
    const tm = new TaskManager();
    const jobs = Array.from({ length: 6 }, (_, i) => controllableJob({ id: `t${i}` }));
    jobs.forEach((j) => tm.submit(j.job));
    expect(countBy(tm, 'running')).toBe(4);
    expect(countBy(tm, 'queued')).toBe(2);
  });

  it('starts queued tasks in FIFO order as capacity frees', async () => {
    const tm = new TaskManager({ config: { maxConcurrent: 2 } });
    const order: string[] = [];
    const jobs = ['a', 'b', 'c', 'd'].map((id) => {
      const c = controllableJob({ id });
      void c.started.then(() => order.push(id));
      return c;
    });
    jobs.forEach((j) => tm.submit(j.job));
    await flush();
    expect(order).toEqual(['a', 'b']); // only first two run

    jobs[0]!.finish();
    await flush();
    expect(order).toEqual(['a', 'b', 'c']); // c (FIFO) starts next, not d
  });

  it('honors a stricter provider-specific concurrency limit', () => {
    const tm = new TaskManager({ config: { maxConcurrent: 4, providerLimits: { p: 2 } } });
    const pJobs = ['p1', 'p2', 'p3'].map((id) => controllableJob({ id, providerId: 'p' }));
    const qJob = controllableJob({ id: 'q1', providerId: 'q' });
    [...pJobs, qJob].forEach((j) => tm.submit(j.job));
    // p capped at 2, q runs → 3 running, 1 (a p job) queued
    expect(countBy(tm, 'running')).toBe(3);
    expect(countBy(tm, 'queued')).toBe(1);
  });

  it('never lets a provider limit exceed the global limit', () => {
    const tm = new TaskManager({ config: { maxConcurrent: 2, providerLimits: { p: 5 } } });
    ['p1', 'p2', 'p3', 'p4'].forEach((id) => tm.submit(controllableJob({ id, providerId: 'p' }).job));
    expect(countBy(tm, 'running')).toBe(2);
  });
});
