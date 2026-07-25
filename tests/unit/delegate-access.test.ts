import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderResponse,
} from '../../src/core/providers/provider.js';

class CapturingProvider implements LlmProvider {
  readonly id = 'cap';
  lastRequest?: CommonCapabilityRequest;
  getCapabilities() {
    return { common: ['delegate' as const], native: [] };
  }
  async healthCheck() {
    return { providerId: this.id, available: true };
  }
  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    this.lastRequest = req;
    return { summary: 'delegated' };
  }
}

function setup() {
  const provider = new CapturingProvider();
  const reg = new ProviderRegistry();
  reg.register(provider);
  const engine = new CommonCapabilityEngine(reg, { host: 'h', primaryAgent: 'claude' });
  return { provider, engine };
}

describe('delegate access control (FR-006)', () => {
  it('defaults to read-only when no access mode is requested', async () => {
    const { provider, engine } = setup();
    await engine.run({ type: 'delegate', providerId: 'cap', objective: 'investigate test' });
    expect(provider.lastRequest?.accessMode).toBe('read-only');
  });

  it('uses workspace-write only when explicitly requested', async () => {
    const { provider, engine } = setup();
    await engine.run({
      type: 'delegate',
      providerId: 'cap',
      objective: 'fix it',
      accessMode: 'workspace-write',
    });
    expect(provider.lastRequest?.accessMode).toBe('workspace-write');
  });
});
