import { describe, it, expect } from 'vitest';
import { normalizeResult } from '../../src/core/results/result-normalizer.js';
import type { ExecutionIdentity } from '../../src/core/results/result.js';

const exec: ExecutionIdentity = {
  host: 'claude-code',
  primaryAgent: 'claude',
  provider: 'fake',
  executionToken: 'tok-1',
  independent: true,
};

describe('normalizeResult', () => {
  it('normalizes a common response into the envelope with advisory metadata', () => {
    const result = normalizeResult({
      taskId: 't1',
      provider: 'fake',
      capabilityType: 'common',
      capabilityId: 'review',
      status: 'completed',
      response: {
        summary: '1 finding',
        findings: [{ severity: 'high', category: 'security', message: 'leak' }],
      },
      execution: exec,
      durationMs: 12,
    });

    expect(result.capabilityType).toBe('common');
    expect(result.findings).toHaveLength(1);
    expect(result.nativeResult).toBeUndefined();
    expect(result.metadata?.advisory).toBe(true);
    expect(result.metadata?.execution).toEqual(exec);
    expect(result.metadata?.durationMs).toBe(12);
  });

  it('preserves native result payload and provider status without normalizing them away', () => {
    const result = normalizeResult({
      taskId: 't2',
      provider: 'codex',
      capabilityType: 'native',
      capabilityId: 'transfer',
      status: 'completed',
      response: {
        summary: 'transferred',
        nativeResult: { threadId: 'abc', extra: [1, 2, 3] },
        providerStatus: { phase: 'done' },
      },
      execution: { ...exec, provider: 'codex' },
      durationMs: 40,
    });

    expect(result.capabilityType).toBe('native');
    expect(result.nativeResult).toEqual({ threadId: 'abc', extra: [1, 2, 3] });
    expect(result.metadata?.providerStatus).toEqual({ phase: 'done' });
  });
});
