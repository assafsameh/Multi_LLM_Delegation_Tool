import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

/** primaryAgent === provider id 'fake' simulates a self-provider invocation. */
function selfProviderEngine(): CommonCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new CommonCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'fake' });
}

describe('independence honesty (FR-019)', () => {
  it('refuses an independence-asserting capability that reuses the primary session', async () => {
    const engine = selfProviderEngine();
    await expect(
      engine.run({ type: 'review', providerId: 'fake', objective: 'x', reusesPrimarySession: true }),
    ).rejects.toMatchObject({ code: 'INDEPENDENT_EXECUTION_UNAVAILABLE' });
  });

  it('allows the same model when it runs in a separate session', async () => {
    const engine = selfProviderEngine();
    const res = await engine.run({
      type: 'review',
      providerId: 'fake',
      objective: 'x',
      reusesPrimarySession: false,
    });
    expect(res.metadata?.execution.independent).toBe(true);
  });
});
