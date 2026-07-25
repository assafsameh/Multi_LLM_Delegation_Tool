import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { loadConfig } from '../../src/core/config/config-loader.js';
import type { LlmProvider } from '../../src/core/providers/provider.js';

describe('CapabilityDiscovery (availability, SC-004)', () => {
  it('does not advertise a native capability whose runtime is unavailable', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider());
    const [fake] = await new CapabilityDiscovery(reg).discoverAll();
    const ids = fake?.native.map((n) => n.id) ?? [];
    expect(ids).not.toContain('fake-native-unavailable');
    expect(ids).toContain('fake-native-capability');
  });

  it('hides a native capability disabled in configuration', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider());
    const config = loadConfig({
      providers: { fake: { enabled: true } },
      nativeCapabilities: { fake: { 'fake-native-write': { enabled: false } } },
    });
    const [fake] = await new CapabilityDiscovery(reg, { config }).discoverAll();
    const ids = fake?.native.map((n) => n.id) ?? [];
    expect(ids).not.toContain('fake-native-write');
    expect(ids).toContain('fake-native-capability');
  });

  it('advertises no capabilities for a disabled provider', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider(), { enabled: false });
    const fake = await new CapabilityDiscovery(reg).discoverProvider('fake');
    expect(fake.enabled).toBe(false);
    expect(fake.common).toEqual([]);
    expect(fake.native).toEqual([]);
  });

  it('advertises no capabilities for an unhealthy provider', async () => {
    const unhealthy: LlmProvider = {
      id: 'down',
      getCapabilities: () => ({ common: ['review'], native: [] }),
      healthCheck: async () => ({ providerId: 'down', available: false, reason: 'auth failed' }),
      executeCommon: async () => ({ summary: 'x' }),
    };
    const reg = new ProviderRegistry();
    reg.register(unhealthy);
    const res = await new CapabilityDiscovery(reg).discoverProvider('down');
    expect(res.available).toBe(false);
    expect(res.reason).toBe('auth failed');
    expect(res.common).toEqual([]);
    expect(res.native).toEqual([]);
  });
});
