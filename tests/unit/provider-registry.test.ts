import { describe, it, expect } from 'vitest';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import type { LlmProvider, ProviderCapabilities } from '../../src/core/providers/provider.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function stubProvider(id: string): LlmProvider {
  const caps: ProviderCapabilities = { common: ['review'], native: [] };
  return {
    id,
    getCapabilities: () => caps,
    healthCheck: async () => ({ providerId: id, available: true }),
    executeCommon: async () => ({ summary: 'ok' }),
  };
}

describe('ProviderRegistry', () => {
  it('registers and retrieves a provider by id', () => {
    const reg = new ProviderRegistry();
    reg.register(stubProvider('codex'));
    expect(reg.get('codex')?.id).toBe('codex');
    expect(reg.list().map((p) => p.id)).toEqual(['codex']);
  });

  it('rejects duplicate provider ids', () => {
    const reg = new ProviderRegistry();
    reg.register(stubProvider('codex'));
    expect(() => reg.register(stubProvider('codex'))).toThrow(OrchestratorError);
  });

  it('require() throws PROVIDER_NOT_FOUND for an unknown id', () => {
    const reg = new ProviderRegistry();
    try {
      reg.require('nope');
      throw new Error('should throw');
    } catch (e) {
      expect((e as OrchestratorError).code).toBe('PROVIDER_NOT_FOUND');
    }
  });

  it('require() throws PROVIDER_DISABLED for a disabled provider', () => {
    const reg = new ProviderRegistry();
    reg.register(stubProvider('glm'), { enabled: false });
    try {
      reg.require('glm');
      throw new Error('should throw');
    } catch (e) {
      expect((e as OrchestratorError).code).toBe('PROVIDER_DISABLED');
    }
  });

  it('require() returns an enabled provider', () => {
    const reg = new ProviderRegistry();
    reg.register(stubProvider('claude'));
    expect(reg.require('claude').id).toBe('claude');
  });
});
