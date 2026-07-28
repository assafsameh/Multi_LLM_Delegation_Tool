import { describe, it, expect } from 'vitest';
import {
  ERROR_CODES,
  RETRIABLE_CODES,
  isRetriable,
  type ErrorCode,
} from '../../src/core/errors/error-codes.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import { withRetry } from '../../src/core/providers/retry-policy.js';

/**
 * T075 — Error normalization + retry-boundary across common and native paths.
 *
 * Two guarantees, locked together:
 *  1. Normalization — every error surfaces as an OrchestratorError whose `retriable`
 *     flag is derived from a single frozen classification (RETRIABLE_CODES), and whose
 *     JSON envelope carries that flag honestly (FR-030).
 *  2. Retry boundary — withRetry retries ONLY transient (retriable) failures, never
 *     non-retriable ones, never unknown errors, and never a non-idempotent write —
 *     verified against real common *and* native error codes (FR-029).
 */

describe('error classification (normalization contract)', () => {
  it('the retriable set is exactly the three documented transient codes', () => {
    expect([...RETRIABLE_CODES].sort()).toEqual(
      [
        'PROVIDER_UNAVAILABLE',
        'PROVIDER_EXECUTION_FAILED',
        'PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE',
      ].sort(),
    );
  });

  it('isRetriable agrees with RETRIABLE_CODES for every known error code', () => {
    for (const code of ERROR_CODES) {
      expect(isRetriable(code)).toBe(RETRIABLE_CODES.has(code));
    }
  });

  it('representative non-retriable codes are classified terminal', () => {
    const terminal: ErrorCode[] = [
      'PROVIDER_AUTH_FAILED',
      'PROVIDER_CAPABILITY_UNSUPPORTED',
      'INVALID_TASK',
      'TASK_TIMED_OUT',
      'TASK_CANCELLED',
      'CANCELLATION_NOT_SUPPORTED',
      'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
      'PROVIDER_NATIVE_INPUT_INVALID',
      'INDEPENDENT_EXECUTION_UNAVAILABLE',
    ];
    for (const code of terminal) expect(isRetriable(code)).toBe(false);
  });

  it('OrchestratorError.retriable and toJSON() mirror the code classification', () => {
    const transient = new OrchestratorError('PROVIDER_EXECUTION_FAILED', 'boom');
    expect(transient.retriable).toBe(true);
    expect(transient.toJSON()).toEqual({
      code: 'PROVIDER_EXECUTION_FAILED',
      message: 'boom',
      retriable: true,
    });

    const terminal = new OrchestratorError('PROVIDER_NATIVE_INPUT_INVALID', 'bad input', {
      field: 'ok',
    });
    expect(terminal.retriable).toBe(false);
    expect(terminal.toJSON()).toEqual({
      code: 'PROVIDER_NATIVE_INPUT_INVALID',
      message: 'bad input',
      retriable: false,
      details: { field: 'ok' },
    });
  });
});

/** Builds a fn that throws `code` the first `failTimes` calls, then returns 'ok'. */
function flaky(code: ErrorCode, failTimes: number) {
  let calls = 0;
  const fn = async (): Promise<string> => {
    calls += 1;
    if (calls <= failTimes) throw new OrchestratorError(code, `${code} transient`);
    return 'ok';
  };
  return { fn, calls: () => calls };
}

describe('retry boundary — common capabilities', () => {
  it('retries a transient PROVIDER_EXECUTION_FAILED then succeeds', async () => {
    const t = flaky('PROVIDER_EXECUTION_FAILED', 1);
    await expect(withRetry(t.fn, { maxAttempts: 2 })).resolves.toBe('ok');
    expect(t.calls()).toBe(2);
  });

  it('never retries a terminal PROVIDER_CAPABILITY_UNSUPPORTED', async () => {
    const t = flaky('PROVIDER_CAPABILITY_UNSUPPORTED', 1);
    await expect(withRetry(t.fn, { maxAttempts: 3 })).rejects.toMatchObject({
      code: 'PROVIDER_CAPABILITY_UNSUPPORTED',
    });
    expect(t.calls()).toBe(1);
  });
});

describe('retry boundary — native capabilities', () => {
  it('retries a transient PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE then succeeds', async () => {
    const t = flaky('PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE', 1);
    await expect(withRetry(t.fn, { maxAttempts: 2 })).resolves.toBe('ok');
    expect(t.calls()).toBe(2);
  });

  it('never retries a terminal PROVIDER_NATIVE_INPUT_INVALID', async () => {
    const t = flaky('PROVIDER_NATIVE_INPUT_INVALID', 1);
    await expect(withRetry(t.fn, { maxAttempts: 3 })).rejects.toMatchObject({
      code: 'PROVIDER_NATIVE_INPUT_INVALID',
    });
    expect(t.calls()).toBe(1);
  });

  it('does not auto-retry a transient failure on a non-idempotent write', async () => {
    // Even a retriable code must not be retried when the operation may have mutated state.
    const t = flaky('PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE', 1);
    await expect(withRetry(t.fn, { maxAttempts: 3, write: true })).rejects.toBeInstanceOf(
      OrchestratorError,
    );
    expect(t.calls()).toBe(1);
  });

  it('does retry a transient failure on an idempotent write', async () => {
    const t = flaky('PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE', 1);
    await expect(
      withRetry(t.fn, { maxAttempts: 3, write: true, idempotent: true }),
    ).resolves.toBe('ok');
    expect(t.calls()).toBe(2);
  });
});

describe('retry boundary — foreign errors are never retried', () => {
  it('rethrows a non-OrchestratorError without retrying', async () => {
    let calls = 0;
    const fn = async (): Promise<string> => {
      calls += 1;
      throw new TypeError('not one of ours');
    };
    await expect(withRetry(fn, { maxAttempts: 3 })).rejects.toBeInstanceOf(TypeError);
    expect(calls).toBe(1);
  });
});
