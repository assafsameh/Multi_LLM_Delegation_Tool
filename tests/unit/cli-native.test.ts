import { describe, it, expect } from 'vitest';
import { runNativeCommand } from '../../src/cli/native-command.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function engine(): NativeCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new FakeProvider());
  return new NativeCapabilityEngine(reg, { host: 'claude-code', primaryAgent: 'claude' });
}

describe('runNativeCommand (/ai:native)', () => {
  it('invokes a native capability and preserves the native result', async () => {
    const out = await runNativeCommand(
      ['--provider', 'fake', '--capability', 'fake-native-capability', '--input', '{"ok":true}'],
      engine(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result.capabilityType).toBe('native');
      expect(out.result.nativeResult).toEqual({
        capability: 'fake-native-capability',
        echo: { ok: true },
      });
    }
  });

  it('requires --provider and --capability', async () => {
    const out = await runNativeCommand(['--provider', 'fake'], engine());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('returns a typed error for an unknown native capability', async () => {
    const out = await runNativeCommand(
      ['--provider', 'fake', '--capability', 'nope'],
      engine(),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('PROVIDER_NATIVE_CAPABILITY_NOT_FOUND');
  });

  it('rejects malformed --input JSON with INVALID_TASK', async () => {
    const out = await runNativeCommand(
      ['--provider', 'fake', '--capability', 'fake-native-capability', '--input', '{not json'],
      engine(),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('passes --allow-write through for write-capable capabilities', async () => {
    const out = await runNativeCommand(
      ['--provider', 'fake', '--capability', 'fake-native-write', '--allow-write'],
      engine(),
    );
    expect(out.ok).toBe(true);
  });
});
