import { describe, it, expect } from 'vitest';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function engine(): NativeCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new NativeCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'claude' });
}

describe('native result preservation (FR-021)', () => {
  it('returns the common envelope with the native payload preserved', async () => {
    const res = await engine().run({
      providerId: 'fake',
      capabilityId: 'fake-native-capability',
      input: { ok: true },
    });
    expect(res.capabilityType).toBe('native');
    expect(res.capabilityId).toBe('fake-native-capability');
    expect(res.status).toBe('completed');
    expect(res.nativeResult).toEqual({ capability: 'fake-native-capability', echo: { ok: true } });
  });

  it('preserves provider-native status and marks the result advisory', async () => {
    const res = await engine().run({
      providerId: 'fake',
      capabilityId: 'fake-native-capability',
      input: { ok: true },
    });
    expect(res.metadata?.providerStatus).toEqual({ phase: 'done' });
    expect(res.metadata?.advisory).toBe(true);
  });
});
