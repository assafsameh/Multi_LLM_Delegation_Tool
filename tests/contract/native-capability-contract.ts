import { describe, it, expect } from 'vitest';
import type { LlmProvider, NativeCapabilityRequest } from '../../src/core/providers/provider.js';
import { ACCESS_MODES, STABILITIES } from '../../src/core/capabilities/types.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

// Native capabilities fail with a typed provider error — native, or session/patch for
// session-coupled capabilities (e.g. Codex session-apply).
const NATIVE_ERROR_PREFIXES = ['PROVIDER_NATIVE_', 'PROVIDER_SESSION_', 'PROVIDER_PATCH_'];

function nativeReq(capabilityId: string, input: unknown): NativeCapabilityRequest {
  return { taskId: 't', providerId: 'p', capabilityId, input, executionMode: 'foreground', timeoutMs: 1000 };
}

/** Shared conformance suite every native capability must pass (contracts/native-capability.md). */
export function runNativeCapabilityContract(name: string, makeProvider: () => LlmProvider): void {
  describe(`NativeCapabilityContract: ${name}`, () => {
    const provider = makeProvider();
    const natives = provider.getCapabilities().native;

    it('declares required metadata on every native capability', () => {
      for (const c of natives) {
        expect(c.id.length).toBeGreaterThan(0);
        expect(c.description.length).toBeGreaterThan(0);
        expect(ACCESS_MODES).toContain(c.accessMode);
        expect(typeof c.supportsBackground).toBe('boolean');
        expect(typeof c.supportsCancellation).toBe('boolean');
        expect(c.resultType.length).toBeGreaterThan(0);
        expect(STABILITIES).toContain(c.stability);
        expect(typeof c.redactionGuaranteed).toBe('boolean');
      }
    });

    it('has unique native capability ids within the provider', () => {
      const ids = natives.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('declares only recognized runtime-requirement keys', () => {
      const known = new Set([
        'requiresSession',
        'requiresGitRepository',
        'requiresHostContext',
        'requiresWorkspace',
        'requiresSpecificCliVersion',
        'requiresAuthentication',
      ]);
      for (const c of natives) {
        for (const key of Object.keys(c.runtimeRequirements ?? {})) {
          expect(known.has(key)).toBe(true);
        }
      }
    });

    it('rejects invalid input for capabilities that declare a schema', async () => {
      if (!provider.executeNative) return;
      for (const c of natives) {
        if (!c.inputSchema) continue;
        await expect(
          provider.executeNative(nativeReq(c.id, { __definitely_invalid__: true })),
        ).rejects.toMatchObject({ code: 'PROVIDER_NATIVE_INPUT_INVALID' });
      }
    });

    it('fails transparently (typed native error) when a capability is unavailable', async () => {
      if (!provider.executeNative) return;
      // Any capability must either resolve with a preserved native result or throw a
      // typed PROVIDER_NATIVE_* error — never a bare error and never silent emulation.
      for (const c of natives) {
        try {
          const res = await provider.executeNative(nativeReq(c.id, { ok: true }));
          expect(res.nativeResult).toBeDefined();
        } catch (e) {
          expect(e).toBeInstanceOf(OrchestratorError);
          const code = (e as OrchestratorError).code;
          expect(NATIVE_ERROR_PREFIXES.some((p) => code.startsWith(p))).toBe(true);
        }
      }
    });
  });
}
