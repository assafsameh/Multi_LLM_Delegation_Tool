import { describe, it, expect } from 'vitest';
import { buildExecutionIdentity } from '../../src/core/providers/execution-identity.js';

const base = { host: 'claude-code', primaryAgent: 'claude' };

describe('buildExecutionIdentity', () => {
  it('is independent when the provider differs from the primary agent', () => {
    const id = buildExecutionIdentity({ ...base, provider: 'codex' });
    expect(id.independent).toBe(true);
  });

  it('is independent when the same model runs in a separate session', () => {
    const id = buildExecutionIdentity({ ...base, provider: 'claude', reusesPrimarySession: false });
    expect(id.independent).toBe(true);
  });

  it('is NOT independent when the same model reuses the primary session', () => {
    const id = buildExecutionIdentity({ ...base, provider: 'claude', reusesPrimarySession: true });
    expect(id.independent).toBe(false);
  });

  it('generates an execution token when none is supplied', () => {
    const id = buildExecutionIdentity({ ...base, provider: 'codex' });
    expect(id.executionToken.length).toBeGreaterThan(0);
  });
});
