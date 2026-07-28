import { describe, it, expect } from 'vitest';
import { KimiProvider } from '../../src/providers/kimi/kimi-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';
import type { CommonCapabilityRequest } from '../../src/core/providers/provider.js';

function commonReq(
  type: CommonCapabilityRequest['type'],
  objective = 'do it',
): CommonCapabilityRequest {
  return {
    taskId: 't',
    type,
    providerId: 'kimi',
    objective,
    context: { objective },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

describe('KimiProvider', () => {
  it('has id "kimi" and declares common capabilities (no invented natives)', () => {
    const p = new KimiProvider(new FakeHttpTransport(), { apiKey: 'k' });
    expect(p.id).toBe('kimi');
    expect(p.getCapabilities().common).toEqual(['review', 'challenge', 'delegate', 'consult']);
    expect(p.getCapabilities().native).toEqual([]);
  });

  it('declares env-based auth via MOONSHOT_API_KEY', () => {
    const p = new KimiProvider(new FakeHttpTransport(), { apiKey: 'k' });
    expect(p.auth).toMatchObject({ kind: 'env', envVar: 'MOONSHOT_API_KEY' });
  });

  it('reports unavailable without an API key (honest discovery)', async () => {
    const p = new KimiProvider(new FakeHttpTransport(), {});
    expect((await p.healthCheck()).available).toBe(false);
    expect((await p.getRuntimeAvailability()).commonUnavailable).toContain('review');
  });

  it('reports available with an API key', async () => {
    const p = new KimiProvider(new FakeHttpTransport(), { apiKey: 'k' });
    expect((await p.healthCheck()).available).toBe(true);
    expect(await p.getRuntimeAvailability()).toEqual({});
  });

  it('executes a common capability via Moonshot chat completions and returns the content', async () => {
    const transport = new FakeHttpTransport(() => ({
      status: 200,
      json: { choices: [{ message: { content: 'Kimi says: looks fine.' } }] },
    }));
    const p = new KimiProvider(transport, { apiKey: 'k' });
    const res = await p.executeCommon(commonReq('review'));
    expect(res.summary).toBe('Kimi says: looks fine.');

    const call = transport.calls[0]!;
    expect(call.url).toBe('https://api.moonshot.ai/v1/chat/completions');
    expect((call.body as { model: string }).model).toBe('kimi-k2-0711-preview');
    expect(call.options.headers?.['Authorization']).toBe('Bearer k');
  });

  it('throws PROVIDER_AUTH_FAILED when executing without an API key', async () => {
    const p = new KimiProvider(new FakeHttpTransport(), {});
    await expect(p.executeCommon(commonReq('review'))).rejects.toMatchObject({
      code: 'PROVIDER_AUTH_FAILED',
    });
  });

  it('throws PROVIDER_EXECUTION_FAILED on a non-2xx response', async () => {
    const transport = new FakeHttpTransport(() => ({ status: 429, json: { error: 'rate limited' } }));
    const p = new KimiProvider(transport, { apiKey: 'k' });
    await expect(p.executeCommon(commonReq('consult'))).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_FAILED',
    });
  });

  it('honors baseUrl and model overrides (e.g. China endpoint / pinned model)', async () => {
    const transport = new FakeHttpTransport();
    const p = new KimiProvider(transport, {
      apiKey: 'k',
      baseUrl: 'https://api.moonshot.cn/v1',
      model: 'moonshot-v1-32k',
    });
    await p.executeCommon(commonReq('delegate'));
    const call = transport.calls[0]!;
    expect(call.url).toBe('https://api.moonshot.cn/v1/chat/completions');
    expect((call.body as { model: string }).model).toBe('moonshot-v1-32k');
  });
});
