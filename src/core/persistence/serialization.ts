import { redactDeep } from '../context/context-redactor.js';
import { ERROR_CODES, type ErrorCode } from '../errors/error-codes.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { PersistedError } from './records.js';

/**
 * Redacts any value destined for the durable store. Persisted data is long-lived,
 * so redaction is applied BEFORE the write (not only on read-back): secrets and
 * secret-named fields never reach disk (FR-026/FR-038 reused at the storage boundary).
 */
export function redactForStorage<T>(value: T): T {
  return redactDeep(value) as T;
}

function isErrorLike(v: unknown): v is { code?: unknown; message?: unknown; retriable?: unknown } {
  return typeof v === 'object' && v !== null;
}

/** Converts any thrown value into a typed, redacted persisted error. */
export function toPersistedError(err: unknown): PersistedError {
  if (err instanceof OrchestratorError) return redactError(err.toJSON());
  if (isErrorLike(err) && typeof err.code === 'string' && typeof err.message === 'string') {
    const code = (ERROR_CODES as readonly string[]).includes(err.code)
      ? (err.code as ErrorCode)
      : 'TASK_FAILED';
    return redactError({
      code,
      message: err.message,
      retriable: err.retriable === true,
      ...(('details' in err && (err as { details?: unknown }).details !== undefined)
        ? { details: (err as { details?: unknown }).details }
        : {}),
    });
  }
  const message = err instanceof Error ? err.message : String(err);
  return redactError({ code: 'TASK_FAILED', message, retriable: false });
}

function redactError(e: PersistedError): PersistedError {
  const out: PersistedError = {
    code: e.code,
    message: redactForStorage(e.message),
    retriable: e.retriable,
  };
  if (e.details !== undefined) out.details = redactForStorage(e.details);
  return out;
}

/** ISO-8601 timestamp from an epoch-ms value (or now). */
export function isoAt(epochMs?: number): string {
  return new Date(epochMs ?? Date.now()).toISOString();
}
