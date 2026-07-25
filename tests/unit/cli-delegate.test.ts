import { describe, it, expect } from 'vitest';
import { runCommonCommand } from '../../src/cli/common-commands.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderResponse,
} from '../../src/core/providers/provider.js';

/** Echoes the resolved access mode so the CLI mapping can be asserted. */
class EchoProvider implements LlmProvider {
  readonly id = 'echo';
  getCapabilities() {
    return { common: ['delegate' as const], native: [] };
  }
  async healthCheck() {
    return { providerId: this.id, available: true };
  }
  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    return { summary: `access:${req.accessMode}` };
  }
}

function engine(): CommonCapabilityEngine {
  const reg = new ProviderRegistry();
  reg.register(new EchoProvider());
  return new CommonCapabilityEngine(reg, { host: 'h', primaryAgent: 'claude' });
}

describe('runCommonCommand delegate (--access)', () => {
  it('passes an explicit --access workspace-write through to the request', async () => {
    const out = await runCommonCommand(
      ['delegate', '--provider', 'echo', '--objective', 'fix', '--access', 'workspace-write'],
      engine(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.result.summary).toBe('access:workspace-write');
  });

  it('defaults delegate to read-only when --access is omitted', async () => {
    const out = await runCommonCommand(
      ['delegate', '--provider', 'echo', '--objective', 'fix'],
      engine(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.result.summary).toBe('access:read-only');
  });
});
