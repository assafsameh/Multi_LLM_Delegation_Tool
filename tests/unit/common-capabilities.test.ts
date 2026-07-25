import { describe, it, expect, beforeEach } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function makeEngine(): CommonCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new CommonCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'claude' });
}

describe('CommonCapabilityEngine (review/challenge/consult)', () => {
  let engine: CommonCapabilityEngine;
  beforeEach(() => {
    engine = makeEngine();
  });

  it('runs review and returns a normalized advisory result', async () => {
    const res = await engine.run({ type: 'review', providerId: 'fake', objective: 'check diff' });
    expect(res.capabilityType).toBe('common');
    expect(res.capabilityId).toBe('review');
    expect(res.status).toBe('completed');
    expect(res.findings).toHaveLength(1);
    expect(res.metadata?.advisory).toBe(true);
  });

  it('runs challenge and returns a normalized result', async () => {
    const res = await engine.run({ type: 'challenge', providerId: 'fake', objective: 'poke holes' });
    expect(res.capabilityId).toBe('challenge');
    expect(res.status).toBe('completed');
  });

  it('rejects write access on a read-only capability', async () => {
    await expect(
      engine.run({
        type: 'review',
        providerId: 'fake',
        objective: 'x',
        accessMode: 'workspace-write',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TASK' });
  });
});
