import { describe, it, expect } from 'vitest';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

describe('OrchestratorError', () => {
  it('carries code, message and details', () => {
    const err = new OrchestratorError('PROVIDER_NOT_FOUND', 'no such provider', { id: 'x' });
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('PROVIDER_NOT_FOUND');
    expect(err.message).toBe('no such provider');
    expect(err.details).toEqual({ id: 'x' });
  });

  it('derives retriable=false for non-transient codes (auth)', () => {
    expect(new OrchestratorError('PROVIDER_AUTH_FAILED', 'x').retriable).toBe(false);
  });

  it('derives retriable=true for transient codes', () => {
    expect(new OrchestratorError('PROVIDER_UNAVAILABLE', 'x').retriable).toBe(true);
  });

  it('serializes to a plain object without leaking a stack by default', () => {
    const json = new OrchestratorError('TASK_TIMED_OUT', 'timed out').toJSON();
    expect(json).toEqual({ code: 'TASK_TIMED_OUT', message: 'timed out', retriable: false });
  });
});
