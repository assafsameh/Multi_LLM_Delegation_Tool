import { describe, it, expect } from 'vitest';
import { HandoffEngine } from '../../src/core/workflows/handoff-engine.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { CapableProvider } from '../support/capable-provider.js';
import type { LlmProvider } from '../../src/core/providers/provider.js';

function setup(provider: LlmProvider) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'claude-code', primaryAgent: 'claude', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'claude-code', primaryAgent: 'claude', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const engine = new HandoffEngine({ providers, discovery, common, native, host: 'claude-code', primaryAgent: 'claude' });
  return { engine };
}

const base = { providerId: 'capable', objective: 'Continue the refactor of the parser' };

describe('Handoff workflow', () => {
  it('context-only mode packages context without delivering it', async () => {
    const res = await setup(new CapableProvider({})).engine.run({ ...base, mode: 'context-only' });
    expect(res.achievedMode).toBe('context-only');
    expect(res.contextItems).toContain('objective');
    expect(res.redaction).toBe('redacted');
    expect(res.status).toBe('completed');
  });

  it('new-provider-session mode when the provider has no native session transfer', async () => {
    const res = await setup(new CapableProvider({})).engine.run(base);
    expect(res.achievedMode).toBe('new-provider-session');
    expect(res.providerSessionRef).toBeTruthy();
  });

  it('native-session-transfer only when the provider genuinely supports it', async () => {
    const res = await setup(new CapableProvider({ withSessionImport: true })).engine.run(base);
    expect(res.achievedMode).toBe('native-session-transfer');
    expect(res.providerSessionRef).toBe('sess-123'); // preserved from the provider
  });

  it('never claims native transfer when the capability is absent (no false claims)', async () => {
    const res = await setup(new CapableProvider({ withApplyDiff: true })).engine.run(base);
    expect(res.achievedMode).not.toBe('native-session-transfer');
  });

  it('falls back from native transfer to new-provider-session when redaction is not guaranteed and not opted-in', async () => {
    const provider = new CapableProvider({ withSessionImport: true, sessionImportRedactionGuaranteed: false });
    const res = await setup(provider).engine.run(base);
    expect(res.achievedMode).toBe('new-provider-session');
  });

  it('performs native transfer with explicit unredacted opt-in', async () => {
    const provider = new CapableProvider({ withSessionImport: true, sessionImportRedactionGuaranteed: false });
    const res = await setup(provider).engine.run({ ...base, allowUnredacted: true });
    expect(res.achievedMode).toBe('native-session-transfer');
    expect(res.redaction).toBe('unredacted-opt-in');
  });

  it('context-only performs no provider invocation (extract/redact before delivery)', async () => {
    const provider = new CapableProvider({});
    const res = await setup(provider).engine.run({ ...base, mode: 'context-only' });
    expect(res.achievedMode).toBe('context-only');
    expect(provider.commonCalls).toEqual([]); // nothing delivered
  });

  it('preserves execution identity and independence honesty', async () => {
    const res = await setup(new CapableProvider({})).engine.run(base);
    expect(res.metadata.execution.host).toBe('claude-code');
    expect(res.metadata.execution.provider).toBe('capable');
    expect(res.metadata.execution.independent).toBe(true);
    expect(res.metadata.advisory).toBe(true);
    expect(res.sourceHost).toBe('claude-code');
    expect(res.targetProvider).toBe('capable');
  });
});
