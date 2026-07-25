import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import type {
  CommonCapabilityId,
  ExecutionMode,
} from '../../src/core/capabilities/types.js';
import type { LlmProvider, ProviderResponse } from '../../src/core/providers/provider.js';

/** Fails transiently `failTimes` times, then succeeds; counts executeCommon calls. */
class FlakyProvider implements LlmProvider {
  calls = 0;
  constructor(
    readonly id: string,
    private readonly supported: CommonCapabilityId[],
    private readonly failTimes: number,
  ) {}
  getCapabilities() {
    return { common: this.supported, native: [] };
  }
  async healthCheck() {
    return { providerId: this.id, available: true };
  }
  async executeCommon(): Promise<ProviderResponse> {
    this.calls += 1;
    if (this.calls <= this.failTimes) {
      throw new OrchestratorError('PROVIDER_UNAVAILABLE', 'transient');
    }
    return { summary: 'ok' };
  }
}

function engineWith(provider: LlmProvider): CommonCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(provider);
  return new CommonCapabilityEngine(reg, { host: 'h', primaryAgent: 'claude' });
}

describe('delegate advisory + retry (FR-028, FR-029)', () => {
  it('returns advisory results (never auto-applied)', async () => {
    const provider = new FlakyProvider('p', ['delegate'], 0);
    const res = await engineWith(provider).run({
      type: 'delegate',
      providerId: 'p',
      objective: 'x',
    });
    expect(res.metadata?.advisory).toBe(true);
  });

  it('retries a transient failure for a read-only capability', async () => {
    const provider = new FlakyProvider('p', ['review'], 1);
    const res = await engineWith(provider).run({ type: 'review', providerId: 'p', objective: 'x' });
    expect(res.status).toBe('completed');
    expect(provider.calls).toBe(2);
  });

  it('does NOT auto-retry a transient failure for a delegate write', async () => {
    const provider = new FlakyProvider('p', ['delegate'], 5);
    const run = engineWith(provider).run({
      type: 'delegate',
      providerId: 'p',
      objective: 'x',
      accessMode: 'workspace-write' as const,
      executionMode: 'foreground' as ExecutionMode,
    });
    await expect(run).rejects.toBeInstanceOf(OrchestratorError);
    expect(provider.calls).toBe(1);
  });
});
