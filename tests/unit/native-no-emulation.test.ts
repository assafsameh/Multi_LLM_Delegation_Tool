import { describe, it, expect } from 'vitest';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function engine(): NativeCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new NativeCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'claude' });
}

describe('no silent emulation of native capabilities (FR-003)', () => {
  it('an unknown native capability throws — it never returns a fabricated result', async () => {
    const run = engine().run({ providerId: 'fake', capabilityId: 'made-up' });
    await expect(run).rejects.toBeInstanceOf(OrchestratorError);
    await expect(run).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND' });
  });

  it('an unavailable native capability throws rather than degrading to a generic response', async () => {
    await expect(
      engine().run({ providerId: 'fake', capabilityId: 'fake-native-unavailable' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE' });
  });

  it('refuses unredactable native context without explicit opt-in (reuses the boundary)', async () => {
    await expect(
      engine().run({
        providerId: 'fake',
        capabilityId: 'fake-native-unredactable',
        nativeContext: { password: 'secret' },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING' });
  });

  it('allows unredactable native context with explicit opt-in', async () => {
    const res = await engine().run({
      providerId: 'fake',
      capabilityId: 'fake-native-unredactable',
      nativeContext: { note: 'ok' },
      allowUnredacted: true,
    });
    expect(res.status).toBe('completed');
  });
});
