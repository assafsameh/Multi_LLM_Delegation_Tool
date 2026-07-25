import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { validateNativeInput } from '../../src/core/capabilities/native-capability.js';
import type { NativeCapabilityDescriptor } from '../../src/core/capabilities/native-capability.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

const base: NativeCapabilityDescriptor = {
  id: 'demo',
  description: 'demo capability',
  accessMode: 'read-only',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'stable',
  redactionGuaranteed: true,
};

describe('validateNativeInput', () => {
  it('returns parsed input when it matches the schema', () => {
    const desc = { ...base, inputSchema: z.object({ ok: z.boolean() }) };
    expect(validateNativeInput(desc, { ok: true })).toEqual({ ok: true });
  });

  it('throws PROVIDER_NATIVE_INPUT_INVALID when input violates the schema', () => {
    const desc = { ...base, inputSchema: z.object({ ok: z.boolean() }) };
    try {
      validateNativeInput(desc, { ok: 'nope' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OrchestratorError);
      expect((e as OrchestratorError).code).toBe('PROVIDER_NATIVE_INPUT_INVALID');
    }
  });

  it('passes input through unchanged when no schema is declared', () => {
    expect(validateNativeInput(base, { anything: 1 })).toEqual({ anything: 1 });
  });
});
