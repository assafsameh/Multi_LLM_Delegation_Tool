import { describe, it, expect } from 'vitest';
import { GlmProvider } from '../../src/providers/glm/glm-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';
import type { CommonCapabilityRequest } from '../../src/core/providers/provider.js';

function commonReq(type: CommonCapabilityRequest['type'], objective = 'do it'): CommonCapabilityRequest {
  return {
    taskId: 't',
    type,
    providerId: 'glm',
    objective,
    context: { objective },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

describe('GlmProvider', () => {
  it('has id "glm" and declares common capabilities', () => {
    const p = new GlmProvider(new FakeHttpTransport(), { apiKey: 'k' });
    expect(p.id).toBe('glm');
    expect(p.getCapabilities().common).toEqual(['review', 'challenge', 'delegate', 'consult']);
    expect(p.getCapabilities().native).toEqual([]);
  });

  it('reports unavailable without an API key (honest — not configured here)', async () => {
    const p = new GlmProvider(new FakeHttpTransport(), {});
    expect((await p.healthCheck()).available).toBe(false);
    expect((await p.getRuntimeAvailability()).commonUnavailable).toContain('review');
  });

  it('reports available with an API key', async () => {
    const p = new GlmProvider(new FakeHttpTransport(), { apiKey: 'k' });
    expect((await p.healthCheck()).available).toBe(true);
    expect(await p.getRuntimeAvailability()).toEqual({});
  });

  it('executes a common capability via chat completions and returns the content', async () => {
    const transport = new FakeHttpTransport(() => ({
      status: 200,
      json: { choices: [{ message: { content: 'GLM says: fine.' } }] },
    }));
    const p = new GlmProvider(transport, { apiKey: 'k' });
    const res = await p.executeCommon(commonReq('review'));
    expect(res.summary).toBe('GLM says: fine.');
    expect(transport.calls[0]!.options.headers?.['Authorization']).toBe('Bearer k');
  });

  it('throws PROVIDER_AUTH_FAILED when executing without an API key', async () => {
    const p = new GlmProvider(new FakeHttpTransport(), {});
    await expect(p.executeCommon(commonReq('review'))).rejects.toMatchObject({
      code: 'PROVIDER_AUTH_FAILED',
    });
  });

  it('throws PROVIDER_EXECUTION_FAILED on a non-2xx response', async () => {
    const transport = new FakeHttpTransport(() => ({ status: 500, json: { error: 'boom' } }));
    const p = new GlmProvider(transport, { apiKey: 'k' });
    await expect(p.executeCommon(commonReq('consult'))).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_FAILED',
    });
  });
});
