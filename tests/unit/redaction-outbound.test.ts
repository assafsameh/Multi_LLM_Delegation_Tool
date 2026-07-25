import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderResponse,
} from '../../src/core/providers/provider.js';

/** Captures the exact context the engine sends outbound. */
class CapturingProvider implements LlmProvider {
  readonly id = 'cap';
  lastRequest?: CommonCapabilityRequest;
  getCapabilities() {
    return { common: ['review' as const], native: [] };
  }
  async healthCheck() {
    return { providerId: this.id, available: true };
  }
  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    this.lastRequest = req;
    return { summary: 'ok' };
  }
}

describe('outbound context redaction (FR-026)', () => {
  it('redacts secrets in objective and context before the provider receives them', async () => {
    const provider = new CapturingProvider();
    const reg = new ProviderRegistry();
    reg.register(provider);
    const engine = new CommonCapabilityEngine(reg, { host: 'h', primaryAgent: 'claude' });

    await engine.run({
      type: 'review',
      providerId: 'cap',
      objective: 'use key sk-abcDEF012345abcDEF012345abcDEF01',
      context: { diff: 'leaked eyJa.eyJb.sigC' },
    });

    const sent = JSON.stringify(provider.lastRequest);
    expect(sent).not.toContain('sk-abcDEF012345abcDEF012345abcDEF01');
    expect(sent).not.toContain('eyJa.eyJb.sigC');
    expect(sent).toContain('«redacted:api_key»');
    expect(sent).toContain('«redacted:token»');
  });
});
