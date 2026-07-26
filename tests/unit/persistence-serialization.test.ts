import { describe, it, expect } from 'vitest';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import {
  toPersistedError,
  redactForStorage,
} from '../../src/core/persistence/serialization.js';

describe('persistence serialization', () => {
  it('converts an OrchestratorError to a persisted error preserving code/retriable', () => {
    const p = toPersistedError(new OrchestratorError('PROVIDER_UNAVAILABLE', 'gone'));
    expect(p).toMatchObject({ code: 'PROVIDER_UNAVAILABLE', message: 'gone', retriable: true });
  });

  it('maps a plain Error to a typed TASK_FAILED persisted error', () => {
    const p = toPersistedError(new Error('boom'));
    expect(p.code).toBe('TASK_FAILED');
    expect(p.message).toBe('boom');
    expect(p.retriable).toBe(false);
  });

  it('redacts secrets in the error message before storage', () => {
    const p = toPersistedError(new OrchestratorError('TASK_FAILED', 'key sk-abcdef0123456789ABCD leaked'));
    expect(p.message).not.toContain('sk-abcdef0123456789ABCD');
    expect(p.message).toContain('«redacted:api_key»');
  });
});

describe('redactForStorage', () => {
  it('redacts secret-named fields recursively', () => {
    const out = redactForStorage({ objective: 'fix', env: { API_KEY: 'sk-abcdef0123456789ABCD', note: 'ok' } }) as {
      env: { API_KEY: string; note: string };
    };
    expect(out.env.API_KEY).toBe('«redacted:secret»');
    expect(out.env.note).toBe('ok');
  });

  it('redacts secret-looking strings inside stored text', () => {
    const out = redactForStorage('token=eyJhbGciOi.JzdWIiOiIx.aBcDeF') as string;
    expect(out).not.toContain('eyJhbGciOi');
  });

  it('returns primitives and undefined unchanged', () => {
    expect(redactForStorage(undefined)).toBeUndefined();
    expect(redactForStorage(42)).toBe(42);
  });
});
