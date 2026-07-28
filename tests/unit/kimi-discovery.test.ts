import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { KimiProvider } from '../../src/providers/kimi/kimi-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';

describe('Kimi capability discovery', () => {
  it('advertises common capabilities when configured with an API key', async () => {
    const reg = new ProviderRegistry();
    reg.register(new KimiProvider(new FakeHttpTransport(), { apiKey: 'k' }));
    const kimi = await new CapabilityDiscovery(reg).discoverProvider('kimi');
    expect(kimi.available).toBe(true);
    expect(kimi.common).toEqual(['review', 'challenge', 'delegate', 'consult']);
  });

  it('advertises nothing when unconfigured (no API key)', async () => {
    const reg = new ProviderRegistry();
    reg.register(new KimiProvider(new FakeHttpTransport(), {}));
    const kimi = await new CapabilityDiscovery(reg).discoverProvider('kimi');
    expect(kimi.available).toBe(false);
    expect(kimi.common).toEqual([]);
  });

  it('surfaces the env-based auth descriptor for setup guidance', async () => {
    const reg = new ProviderRegistry();
    reg.register(new KimiProvider(new FakeHttpTransport(), {}));
    const kimi = await new CapabilityDiscovery(reg).discoverProvider('kimi');
    expect(kimi.auth).toMatchObject({ kind: 'env', envVar: 'MOONSHOT_API_KEY' });
  });
});
