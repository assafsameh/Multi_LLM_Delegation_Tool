import { describe, it, expect } from 'vitest';
import { createLogger } from '../../src/core/logging/logger.js';

describe('createLogger', () => {
  it('emits structured JSON records to its sink', () => {
    const lines: string[] = [];
    const log = createLogger({ write: (s) => lines.push(s) });
    log.info({ event: 'task.created', taskId: 't1' }, 'created');
    const rec = JSON.parse(lines[0]!);
    expect(rec.event).toBe('task.created');
    expect(rec.taskId).toBe('t1');
  });

  it('redacts secret-named fields before they reach the sink (FR-038)', () => {
    const lines: string[] = [];
    const log = createLogger({ write: (s) => lines.push(s) });
    log.info({ event: 'auth', password: 'hunter2', apiKey: 'sk-plainkey' }, 'auth attempt');
    const rec = JSON.parse(lines[0]!);
    expect(rec.password).toBe('«redacted:secret»');
    expect(rec.apiKey).toBe('«redacted:secret»');
    expect(JSON.stringify(rec)).not.toContain('hunter2');
  });

  it('redacts secret patterns embedded in message-level string fields', () => {
    const lines: string[] = [];
    const log = createLogger({ write: (s) => lines.push(s) });
    log.info({ event: 'ctx', note: 'token eyJa.eyJb.sigC leaked' }, 'ctx');
    const rec = JSON.parse(lines[0]!);
    expect(rec.note).toContain('«redacted:token»');
  });
});
