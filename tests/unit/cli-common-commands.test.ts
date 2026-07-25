import { describe, it, expect } from 'vitest';
import { runCommonCommand } from '../../src/cli/common-commands.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function engine(): CommonCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new CommonCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'claude' });
}

describe('runCommonCommand (host command surface)', () => {
  it('returns an ok envelope with a normalized result for review', async () => {
    const out = await runCommonCommand(
      ['review', '--provider', 'fake', '--objective', 'check the diff'],
      engine(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result.capabilityId).toBe('review');
      expect(out.result.metadata?.advisory).toBe(true);
    }
  });

  it('returns a typed error envelope for an unsupported capability', async () => {
    const out = await runCommonCommand(
      ['consult', '--provider', 'fake', '--objective', 'q'],
      engine(),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('PROVIDER_CAPABILITY_UNSUPPORTED');
  });

  it('rejects a missing --provider with INVALID_TASK', async () => {
    const out = await runCommonCommand(['review', '--objective', 'q'], engine());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('rejects an unknown command with INVALID_TASK', async () => {
    const out = await runCommonCommand(['frobnicate', '--provider', 'fake'], engine());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });
});
