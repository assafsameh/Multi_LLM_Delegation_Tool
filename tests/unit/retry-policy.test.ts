import { describe, it, expect } from 'vitest';
import { withRetry } from '../../src/core/providers/retry-policy.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function failing(code: 'PROVIDER_UNAVAILABLE' | 'PROVIDER_AUTH_FAILED', failTimes: number) {
  let calls = 0;
  const fn = async () => {
    calls += 1;
    if (calls <= failTimes) throw new OrchestratorError(code, 'boom');
    return 'ok';
  };
  return { fn: fn as () => Promise<string>, calls: () => calls };
}

describe('withRetry', () => {
  it('returns immediately on success without extra attempts', async () => {
    const t = failing('PROVIDER_UNAVAILABLE', 0);
    expect(await withRetry(t.fn, {})).toBe('ok');
    expect(t.calls()).toBe(1);
  });

  it('retries a transient (retriable) failure then succeeds', async () => {
    const t = failing('PROVIDER_UNAVAILABLE', 1);
    expect(await withRetry(t.fn, { maxAttempts: 3 })).toBe('ok');
    expect(t.calls()).toBe(2);
  });

  it('does not retry a non-retriable failure', async () => {
    const t = failing('PROVIDER_AUTH_FAILED', 1);
    await expect(withRetry(t.fn, { maxAttempts: 3 })).rejects.toMatchObject({
      code: 'PROVIDER_AUTH_FAILED',
    });
    expect(t.calls()).toBe(1);
  });

  it('does not auto-retry a non-idempotent write even when transient', async () => {
    const t = failing('PROVIDER_UNAVAILABLE', 1);
    await expect(withRetry(t.fn, { maxAttempts: 3, write: true })).rejects.toBeInstanceOf(
      OrchestratorError,
    );
    expect(t.calls()).toBe(1);
  });

  it('retries an idempotent write on transient failure', async () => {
    const t = failing('PROVIDER_UNAVAILABLE', 1);
    expect(await withRetry(t.fn, { maxAttempts: 3, write: true, idempotent: true })).toBe('ok');
    expect(t.calls()).toBe(2);
  });

  it('stops after maxAttempts and throws the last error', async () => {
    const t = failing('PROVIDER_UNAVAILABLE', 99);
    await expect(withRetry(t.fn, { maxAttempts: 2 })).rejects.toBeInstanceOf(OrchestratorError);
    expect(t.calls()).toBe(2);
  });
});
