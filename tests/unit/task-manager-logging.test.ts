import { describe, it, expect } from 'vitest';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { createLogger } from '../../src/core/logging/logger.js';
import { controllableJob } from '../support/jobs.js';

describe('TaskManager structured logging (FR-038)', () => {
  it('logs lifecycle transitions through a secret-safe logger', async () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (s) => lines.push(s) });
    const tm = new TaskManager({ logger });

    const c = controllableJob({ id: 't1' });
    tm.submit(c.job);
    await c.started;
    c.finish();
    await tm.waitFor('t1');

    const events = lines.map((l) => JSON.parse(l).event);
    expect(events).toContain('task.queued');
    expect(events).toContain('task.started');
    expect(events).toContain('task.completed');
  });

  it('never writes secret-named fields verbatim', () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (s) => lines.push(s) });
    logger.info({ event: 'task.started', password: 'hunter2' });
    expect(lines.join('')).not.toContain('hunter2');
    expect(JSON.parse(lines[0]!).password).toBe('«redacted:secret»');
  });
});
