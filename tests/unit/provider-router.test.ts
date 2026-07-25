import { describe, it, expect } from 'vitest';
import { ProviderRouter } from '../../src/core/providers/provider-router.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
} from '../../src/core/providers/provider.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function makeProvider(available: boolean): LlmProvider {
  return {
    id: 'p',
    getCapabilities: () => ({ common: ['review'], native: [] }),
    healthCheck: async () => ({ providerId: 'p', available }),
    executeCommon: async () => ({ summary: 'ok' }),
  };
}

const req: CommonCapabilityRequest = {
  taskId: 't',
  type: 'review',
  providerId: 'p',
  objective: 'x',
  context: { objective: 'x' },
  executionMode: 'foreground',
  accessMode: 'read-only',
  timeoutMs: 1000,
};

describe('ProviderRouter.dispatchCommon', () => {
  it('dispatches to a healthy provider and returns its response', async () => {
    const res = await new ProviderRouter().dispatchCommon(makeProvider(true), req);
    expect(res.summary).toBe('ok');
  });

  it('throws PROVIDER_UNAVAILABLE when the provider is unhealthy', async () => {
    await expect(
      new ProviderRouter().dispatchCommon(makeProvider(false), req),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('surfaces the failure as a typed OrchestratorError', async () => {
    await expect(
      new ProviderRouter().dispatchCommon(makeProvider(false), req),
    ).rejects.toBeInstanceOf(OrchestratorError);
  });
});
