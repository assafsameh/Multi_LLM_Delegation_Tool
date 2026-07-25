import { describe, it, expect } from 'vitest';
import { resolveTimeout } from '../../src/core/tasks/timeout.js';

describe('resolveTimeout (precedence)', () => {
  it('falls back to 5min for foreground and 30min for background', () => {
    expect(resolveTimeout({ executionMode: 'foreground' })).toBe(5 * 60_000);
    expect(resolveTimeout({ executionMode: 'background' })).toBe(30 * 60_000);
  });

  it('uses global config over the default', () => {
    expect(resolveTimeout({ executionMode: 'foreground', globalTimeoutMs: 1000 })).toBe(1000);
  });

  it('uses provider/capability override over global', () => {
    expect(
      resolveTimeout({ executionMode: 'foreground', globalTimeoutMs: 1000, providerTimeoutMs: 500 }),
    ).toBe(500);
  });

  it('uses task-level override over everything', () => {
    expect(
      resolveTimeout({
        executionMode: 'foreground',
        globalTimeoutMs: 1000,
        providerTimeoutMs: 500,
        taskTimeoutMs: 42,
      }),
    ).toBe(42);
  });
});
