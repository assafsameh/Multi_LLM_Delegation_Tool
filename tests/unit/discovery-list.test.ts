import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function discovery(): CapabilityDiscovery {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new CapabilityDiscovery(reg);
}

describe('CapabilityDiscovery (listing)', () => {
  it('reports provider id, enabled and availability', async () => {
    const [fake] = await discovery().discoverAll();
    expect(fake?.id).toBe('fake');
    expect(fake?.enabled).toBe(true);
    expect(fake?.available).toBe(true);
  });

  it('lists common and native capabilities separately', async () => {
    const [fake] = await discovery().discoverAll();
    expect(fake?.common).toEqual(['review', 'challenge']);
    const nativeIds = fake?.native.map((n) => n.id) ?? [];
    expect(nativeIds).toContain('fake-native-capability');
    expect(fake?.common).not.toContain('fake-native-capability');
  });

  it('exposes native metadata: stability, access mode, background & cancellation support', async () => {
    const [fake] = await discovery().discoverAll();
    const cap = fake?.native.find((n) => n.id === 'fake-native-capability');
    expect(cap?.stability).toBe('stable');
    expect(cap?.accessMode).toBe('read-only');
    expect(cap?.supportsBackground).toBe(true);
    expect(cap?.supportsCancellation).toBe(true);
  });

  it('can discover a single provider by id', async () => {
    const one = await discovery().discoverProvider('fake');
    expect(one.id).toBe('fake');
  });
});
