import { describe, it, expect } from 'vitest';
import { prepareNativeContext } from '../../src/core/context/native-context-adapter.js';
import type { NativeCapabilityDescriptor } from '../../src/core/capabilities/native-capability.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

const desc = (redactionGuaranteed: boolean): NativeCapabilityDescriptor => ({
  id: 'transfer',
  description: 'x',
  accessMode: 'read-only',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'stable',
  redactionGuaranteed,
});

describe('prepareNativeContext', () => {
  it('redacts the payload when redaction is guaranteed', () => {
    const out = prepareNativeContext(desc(true), { password: 'pw', note: 'ok' });
    expect(out.redacted).toBe(true);
    expect((out.payload as Record<string, unknown>).password).toBe('«redacted:secret»');
  });

  it('passes payload through unredacted only with explicit opt-in, flagged redacted=false', () => {
    const out = prepareNativeContext(desc(false), { password: 'pw' }, { allowUnredacted: true });
    expect(out.redacted).toBe(false);
    expect((out.payload as Record<string, unknown>).password).toBe('pw');
  });

  it('refuses unredactable context without opt-in', () => {
    try {
      prepareNativeContext(desc(false), { password: 'pw' });
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(OrchestratorError);
      expect((e as OrchestratorError).code).toBe('PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING');
    }
  });
});
