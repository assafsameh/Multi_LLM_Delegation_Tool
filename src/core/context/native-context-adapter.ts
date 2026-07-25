import type { NativeCapabilityDescriptor } from '../capabilities/native-capability.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import { redactDeep } from './context-redactor.js';

export interface PreparedNativeContext {
  payload: unknown;
  /** Whether the returned payload passed the redaction boundary. */
  redacted: boolean;
}

export interface PrepareNativeOptions {
  /** Explicit opt-in to send unredactable context (FR-026). */
  allowUnredacted?: boolean;
}

/**
 * Prepares provider-specific native context against the redaction boundary (FR-026).
 * When the capability guarantees redaction, the payload is redacted. When it does not,
 * the caller must explicitly opt in; otherwise the request is refused.
 */
export function prepareNativeContext(
  descriptor: NativeCapabilityDescriptor,
  context: unknown,
  options: PrepareNativeOptions = {},
): PreparedNativeContext {
  if (descriptor.redactionGuaranteed) {
    return { payload: redactDeep(context), redacted: true };
  }
  if (options.allowUnredacted === true) {
    return { payload: context, redacted: false };
  }
  throw new OrchestratorError(
    'PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING',
    `Native capability '${descriptor.id}' cannot guarantee redaction; explicit opt-in required`,
  );
}
