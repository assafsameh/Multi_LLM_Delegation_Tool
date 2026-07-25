import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';

describe('Codex capability discovery', () => {
  it('advertises common + native capabilities when codex is present', async () => {
    const reg = new ProviderRegistry();
    reg.register(new CodexProvider(new FakeCliRunner({ present: true })));
    const codex = await new CapabilityDiscovery(reg).discoverProvider('codex');
    expect(codex.available).toBe(true);
    expect(codex.common).toEqual(['review', 'challenge', 'delegate', 'consult']);
    expect(codex.native.map((n) => n.id)).toEqual(['apply-diff', 'session-apply']);
  });

  it('advertises nothing when codex is not installed', async () => {
    const reg = new ProviderRegistry();
    reg.register(new CodexProvider(new FakeCliRunner({ present: false })));
    const codex = await new CapabilityDiscovery(reg).discoverProvider('codex');
    expect(codex.available).toBe(false);
    expect(codex.common).toEqual([]);
    expect(codex.native).toEqual([]);
  });
});
