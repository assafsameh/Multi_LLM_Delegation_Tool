import { OrchestratorError } from '../errors/orchestrator-error.js';

export interface RetryOptions {
  /** Maximum total attempts (default 2 = one retry). */
  maxAttempts?: number;
  /** Whether the operation may modify state. */
  write?: boolean;
  /** Whether a write operation is safe to repeat. */
  idempotent?: boolean;
}

/**
 * Runs `fn` with bounded retry (FR-029). Non-retriable errors are never retried;
 * unknown (non-orchestrator) errors are never retried; write operations are not
 * auto-retried unless declared idempotent. There is no infinite retry.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 2;
  const writeBlocksRetry = options.write === true && options.idempotent !== true;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      const canRetry =
        e instanceof OrchestratorError &&
        e.retriable &&
        !writeBlocksRetry &&
        attempt < maxAttempts;
      if (!canRetry) throw e;
    }
  }
  throw lastError;
}
