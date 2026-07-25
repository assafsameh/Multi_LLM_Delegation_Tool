import type { ZodTypeAny } from 'zod';
import type { AccessMode, Stability } from './types.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';

export interface NativeRuntimeRequirements {
  requiresSession?: boolean;
  requiresGitRepository?: boolean;
  requiresHostContext?: boolean;
  requiresWorkspace?: boolean;
  requiresSpecificCliVersion?: string;
  requiresAuthentication?: boolean;
}

/** Metadata every native capability declares (FR-009, contracts/native-capability.md). */
export interface NativeCapabilityDescriptor {
  id: string;
  description: string;
  inputSchema?: ZodTypeAny;
  accessMode: AccessMode;
  supportsBackground: boolean;
  supportsCancellation: boolean;
  resultType: string;
  stability: Stability;
  runtimeRequirements?: NativeRuntimeRequirements;
  /** false ⇒ redaction cannot be guaranteed; requires explicit opt-in (FR-026). */
  redactionGuaranteed: boolean;
}

/**
 * Validates native capability input against its declared schema (FR-011).
 * Returns the parsed value; throws PROVIDER_NATIVE_INPUT_INVALID on mismatch.
 * With no schema, input passes through unchanged.
 */
export function validateNativeInput(
  descriptor: NativeCapabilityDescriptor,
  input: unknown,
): unknown {
  if (!descriptor.inputSchema) return input;
  const parsed = descriptor.inputSchema.safeParse(input);
  if (!parsed.success) {
    throw new OrchestratorError(
      'PROVIDER_NATIVE_INPUT_INVALID',
      `Invalid input for native capability '${descriptor.id}'`,
      parsed.error.issues,
    );
  }
  return parsed.data;
}
