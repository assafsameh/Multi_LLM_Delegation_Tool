import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

describe('unsupported common capability (FR-003)', () => {
  it('surfaces PROVIDER_CAPABILITY_UNSUPPORTED without emulation', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider()); // supports review + challenge, not consult
    const engine = new CommonCapabilityEngine(reg, { host: 'h', primaryAgent: 'claude' });

    await expect(
      engine.run({ type: 'consult', providerId: 'fake', objective: 'should this fail closed?' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CAPABILITY_UNSUPPORTED' });
  });

  it('surfaces PROVIDER_NOT_FOUND for an unknown provider', async () => {
    const engine = new CommonCapabilityEngine(new ProviderRegistry(), {
      host: 'h',
      primaryAgent: 'claude',
    });
    await expect(
      engine.run({ type: 'review', providerId: 'ghost', objective: 'x' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' });
  });
});
