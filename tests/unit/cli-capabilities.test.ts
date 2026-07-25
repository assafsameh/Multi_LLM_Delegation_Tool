import { describe, it, expect } from 'vitest';
import { runCapabilitiesCommand } from '../../src/cli/capabilities-command.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function discovery(): CapabilityDiscovery {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new CapabilityDiscovery(reg);
}

describe('runCapabilitiesCommand', () => {
  it('lists all providers with separated common and native capabilities', async () => {
    const out = await runCapabilitiesCommand([], discovery());
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.providers).toHaveLength(1);
      const fake = out.providers[0]!;
      expect(fake.id).toBe('fake');
      expect(fake.common).toEqual(['review', 'challenge']);
      expect(fake.native.map((n) => n.id)).not.toContain('fake-native-unavailable');
    }
  });

  it('scopes discovery to a single provider with --provider', async () => {
    const out = await runCapabilitiesCommand(['--provider', 'fake'], discovery());
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.providers).toHaveLength(1);
      expect(out.providers[0]!.id).toBe('fake');
    }
  });

  it('returns a typed error for an unknown provider', async () => {
    const out = await runCapabilitiesCommand(['--provider', 'ghost'], discovery());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('PROVIDER_NOT_FOUND');
  });
});
