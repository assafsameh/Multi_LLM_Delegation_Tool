import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import type {
  LlmProvider,
  ProviderCapabilities,
  ProviderHealth,
} from '../../src/core/providers/provider.js';

describe('provider auth descriptor via discovery', () => {
  it('surfaces the auth descriptor for an available provider', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider());
    const out = await new CapabilityDiscovery(reg).discoverProvider('fake');
    expect(out.available).toBe(true);
    expect(out.auth).toEqual({ kind: 'session' });
  });

  it('surfaces the auth descriptor even when the provider is unavailable', async () => {
    const unavailable: LlmProvider = {
      id: 'needs-key',
      auth: { kind: 'env', envVar: 'NEEDS_KEY' },
      getCapabilities(): ProviderCapabilities {
        return { common: [], native: [] };
      },
      async healthCheck(): Promise<ProviderHealth> {
        return { providerId: 'needs-key', available: false, reason: 'no key' };
      },
      async executeCommon() {
        throw new Error('unused');
      },
    };
    const reg = new ProviderRegistry();
    reg.register(unavailable);
    const out = await new CapabilityDiscovery(reg).discoverProvider('needs-key');
    expect(out.available).toBe(false);
    expect(out.auth).toEqual({ kind: 'env', envVar: 'NEEDS_KEY' });
  });

  it('surfaces the auth descriptor even when the provider is disabled', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider(), { enabled: false });
    const out = await new CapabilityDiscovery(reg).discoverProvider('fake');
    expect(out.enabled).toBe(false);
    expect(out.auth).toEqual({ kind: 'session' });
  });
});
