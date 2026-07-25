import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { GlmProvider } from '../../src/providers/glm/glm-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';

describe('GLM capability discovery', () => {
  it('advertises common capabilities when configured with an API key', async () => {
    const reg = new ProviderRegistry();
    reg.register(new GlmProvider(new FakeHttpTransport(), { apiKey: 'k' }));
    const glm = await new CapabilityDiscovery(reg).discoverProvider('glm');
    expect(glm.available).toBe(true);
    expect(glm.common).toEqual(['review', 'challenge', 'delegate', 'consult']);
  });

  it('advertises nothing when unconfigured (no API key)', async () => {
    const reg = new ProviderRegistry();
    reg.register(new GlmProvider(new FakeHttpTransport(), {}));
    const glm = await new CapabilityDiscovery(reg).discoverProvider('glm');
    expect(glm.available).toBe(false);
    expect(glm.common).toEqual([]);
  });
});
