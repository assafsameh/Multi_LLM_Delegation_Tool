import { describe, it, expect } from 'vitest';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { loadConfig } from '../../src/core/config/config-loader.js';
import type { LlmProvider } from '../../src/core/providers/provider.js';

function engine(reg: ProviderRegistry, config?: ReturnType<typeof loadConfig>) {
  return new NativeCapabilityEngine(reg, {
    host: 'claude-code',
    primaryAgent: 'claude',
    ...(config ? { config } : {}),
  });
}

function withFake(): ProviderRegistry {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return reg;
}

describe('native validation pipeline (FR-010)', () => {
  it('PROVIDER_NOT_FOUND for an unknown provider', async () => {
    await expect(
      engine(withFake()).run({ providerId: 'ghost', capabilityId: 'x' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' });
  });

  it('PROVIDER_DISABLED for a disabled provider', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider(), { enabled: false });
    await expect(
      engine(reg).run({ providerId: 'fake', capabilityId: 'fake-native-capability' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_DISABLED' });
  });

  it('PROVIDER_UNAVAILABLE for an unhealthy provider', async () => {
    const down: LlmProvider = {
      id: 'down',
      getCapabilities: () => ({ common: [], native: [] }),
      healthCheck: async () => ({ providerId: 'down', available: false }),
      executeCommon: async () => ({ summary: 'x' }),
      executeNative: async () => ({ summary: 'x' }),
    };
    const reg = new ProviderRegistry();
    reg.register(down);
    await expect(engine(reg).run({ providerId: 'down', capabilityId: 'x' })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
  });

  it('PROVIDER_NATIVE_CAPABILITY_NOT_FOUND for an unknown capability', async () => {
    await expect(
      engine(withFake()).run({ providerId: 'fake', capabilityId: 'nope' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND' });
  });

  it('PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED when disabled in config', async () => {
    const config = loadConfig({
      providers: { fake: { enabled: true } },
      nativeCapabilities: { fake: { 'fake-native-capability': { enabled: false } } },
    });
    await expect(
      engine(withFake(), config).run({
        providerId: 'fake',
        capabilityId: 'fake-native-capability',
        input: { ok: true },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED' });
  });

  it('PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE when runtime-unavailable', async () => {
    await expect(
      engine(withFake()).run({ providerId: 'fake', capabilityId: 'fake-native-unavailable' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE' });
  });

  it('PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING when a required condition is absent', async () => {
    await expect(
      engine(withFake()).run({
        providerId: 'fake',
        capabilityId: 'fake-native-needs-git',
        execContext: { hasGitRepository: false },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING' });
  });

  it('PROVIDER_NATIVE_INPUT_INVALID when input violates the schema', async () => {
    await expect(
      engine(withFake()).run({
        providerId: 'fake',
        capabilityId: 'fake-native-capability',
        input: { ok: 'nope' },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_INPUT_INVALID' });
  });

  it('INVALID_TASK when a write-capable native capability is not authorized', async () => {
    await expect(
      engine(withFake()).run({ providerId: 'fake', capabilityId: 'fake-native-write' }),
    ).rejects.toMatchObject({ code: 'INVALID_TASK' });
  });

  it('succeeds for a write capability with explicit authorization', async () => {
    const res = await engine(withFake()).run({
      providerId: 'fake',
      capabilityId: 'fake-native-write',
      allowWrite: true,
    });
    expect(res.status).toBe('completed');
  });
});
