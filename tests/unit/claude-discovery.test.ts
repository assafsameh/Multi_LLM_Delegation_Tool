import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { ClaudeProvider } from '../../src/providers/claude/claude-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';

describe('Claude capability discovery', () => {
  it('advertises common capabilities (and no native) when claude is present', async () => {
    const reg = new ProviderRegistry();
    reg.register(new ClaudeProvider(new FakeCliRunner({ present: true })));
    const claude = await new CapabilityDiscovery(reg).discoverProvider('claude');
    expect(claude.available).toBe(true);
    expect(claude.common).toEqual(['review', 'challenge', 'delegate', 'consult']);
    expect(claude.native).toEqual([]);
  });

  it('advertises nothing when claude is not installed', async () => {
    const reg = new ProviderRegistry();
    reg.register(new ClaudeProvider(new FakeCliRunner({ present: false })));
    const claude = await new CapabilityDiscovery(reg).discoverProvider('claude');
    expect(claude.available).toBe(false);
    expect(claude.common).toEqual([]);
  });
});
