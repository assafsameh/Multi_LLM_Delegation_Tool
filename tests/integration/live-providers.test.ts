import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { ClaudeProvider } from '../../src/providers/claude/claude-provider.js';
import { ExecaCliRunner } from '../../src/transports/cli/cli-runner.js';
import { ClaudeCodeHost } from '../../src/hosts/claude-code/claude-code-host.js';

/**
 * Opt-in live-provider verification. Runs ONLY under `INTEGRATION=1` (see vitest.config.ts)
 * so normal CI stays credential-free. Availability probes are cheap/local (`--version`);
 * real LLM invocation is additionally gated behind `LIVE_LLM=1` to avoid burning quota.
 */
describe('live providers (opt-in)', () => {
  it('reflects real Codex/Claude runtime availability in discovery', async () => {
    const reg = new ProviderRegistry();
    reg.register(new CodexProvider(new ExecaCliRunner('codex')));
    reg.register(new ClaudeProvider(new ExecaCliRunner('claude')));
    const all = await new CapabilityDiscovery(reg).discoverAll();
    for (const p of all) {
      // availability must be a real boolean derived from the binary probe
      expect(typeof p.available).toBe('boolean');
      if (p.available) expect(p.common.length).toBeGreaterThan(0);
      else expect(p.common).toEqual([]);
    }
  });

  it.runIf(process.env.LIVE_LLM === '1')(
    'runs a real Codex consult end-to-end through the host',
    async () => {
      const reg = new ProviderRegistry();
      reg.register(new CodexProvider(new ExecaCliRunner('codex')));
      const host = new ClaudeCodeHost({ registry: reg, host: 'test', primaryAgent: 'test' });
      const out = (await host.dispatch('consult', [
        '--provider',
        'codex',
        '--objective',
        'Reply with exactly one word: PONG.',
      ])) as { ok: boolean; result?: { summary?: string } };
      expect(out.ok).toBe(true);
      expect(out.result?.summary).toBeTruthy();
    },
    180_000,
  );

  it.runIf(process.env.LIVE_LLM === '1')(
    'runs a real Claude consult end-to-end through the host',
    async () => {
      const reg = new ProviderRegistry();
      reg.register(new ClaudeProvider(new ExecaCliRunner('claude')));
      const host = new ClaudeCodeHost({ registry: reg, host: 'test', primaryAgent: 'test' });
      const out = (await host.dispatch('consult', [
        '--provider',
        'claude',
        '--objective',
        'Reply with exactly one word: PONG.',
      ])) as { ok: boolean; result?: { summary?: string } };
      expect(out.ok).toBe(true);
      expect(out.result?.summary).toBeTruthy();
    },
    180_000,
  );
});
