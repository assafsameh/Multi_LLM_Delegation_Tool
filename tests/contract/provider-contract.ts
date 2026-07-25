import { describe, it, expect } from 'vitest';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  NativeCapabilityRequest,
} from '../../src/core/providers/provider.js';
import type { CommonCapabilityId } from '../../src/core/capabilities/types.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

function commonReq(type: CommonCapabilityId, objective: string): CommonCapabilityRequest {
  return {
    taskId: 't-contract',
    type,
    providerId: 'p',
    objective,
    context: { objective },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

function nativeReq(capabilityId: string, input: unknown): NativeCapabilityRequest {
  return { taskId: 't-native', providerId: 'p', capabilityId, input, executionMode: 'foreground', timeoutMs: 1000 };
}

/** Shared conformance suite every provider must pass (contracts/provider-contract.md). */
export function runProviderContract(name: string, makeProvider: () => LlmProvider): void {
  describe(`ProviderContract: ${name}`, () => {
    it('exposes a non-empty provider id', () => {
      expect(makeProvider().id.length).toBeGreaterThan(0);
    });

    it('reports health', async () => {
      const health = await makeProvider().healthCheck();
      expect(health.providerId).toBe(makeProvider().id);
      expect(typeof health.available).toBe('boolean');
    });

    it('declares common and native capabilities', () => {
      const caps = makeProvider().getCapabilities();
      expect(Array.isArray(caps.common)).toBe(true);
      expect(Array.isArray(caps.native)).toBe(true);
    });

    it('executes a supported common capability', async () => {
      const provider = makeProvider();
      const supported = provider.getCapabilities().common[0];
      if (!supported) return;
      const res = await provider.executeCommon(commonReq(supported, 'do it'));
      expect(res).toBeTypeOf('object');
    });

    it('rejects an unsupported common capability', async () => {
      const provider = makeProvider();
      const all: CommonCapabilityId[] = ['review', 'challenge', 'delegate', 'consult'];
      const unsupported = all.find((c) => !provider.getCapabilities().common.includes(c));
      if (!unsupported) return;
      await expect(provider.executeCommon(commonReq(unsupported, 'x'))).rejects.toMatchObject({
        code: 'PROVIDER_CAPABILITY_UNSUPPORTED',
      });
    });

    it('rejects an unknown native capability', async () => {
      const provider = makeProvider();
      if (!provider.executeNative) return;
      await expect(provider.executeNative(nativeReq('___nope___', {}))).rejects.toMatchObject({
        code: 'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
      });
    });

    it('preserves native result payload for an available capability', async () => {
      const provider = makeProvider();
      if (!provider.executeNative) return;
      const withSchema = provider
        .getCapabilities()
        .native.find((c) => c.inputSchema && c.id !== 'fake-native-unavailable');
      if (!withSchema) return;
      const res = await provider.executeNative(nativeReq(withSchema.id, { ok: true }));
      expect(res.nativeResult).toBeDefined();
    });

    it('reports cancellation support accurately', async () => {
      const provider = makeProvider();
      if (!provider.cancel) return;
      const outcome = await provider.cancel('t-contract');
      expect(outcome.outcome).toBeTypeOf('string');
    });

    it('does not leak secrets in common output', async () => {
      const provider = makeProvider();
      const supported = provider.getCapabilities().common[0];
      if (!supported) return;
      const secret = 'eyJhbGciOiJ.eyJzdWIi.SflKxwRJ';
      const res = await provider.executeCommon(commonReq(supported, `context ${secret} here`));
      expect(JSON.stringify(res)).not.toContain(secret);
    });

    it('reports runtime availability only for capabilities it advertises', async () => {
      const provider = makeProvider();
      if (!provider.getRuntimeAvailability) return;
      const avail = await provider.getRuntimeAvailability();
      const caps = provider.getCapabilities();
      const nativeIds = caps.native.map((n) => n.id);
      for (const id of avail.nativeUnavailable ?? []) expect(nativeIds).toContain(id);
      for (const id of avail.commonUnavailable ?? []) expect(caps.common).toContain(id);
    });

    it('throws OrchestratorError (typed) rather than bare errors on failure', async () => {
      const provider = makeProvider();
      if (!provider.executeNative) return;
      await expect(provider.executeNative(nativeReq('___nope___', {}))).rejects.toBeInstanceOf(
        OrchestratorError,
      );
    });
  });
}
