import { z } from 'zod';
import { redactText } from '../../core/context/context-redactor.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import { validateNativeInput } from '../../core/capabilities/native-capability.js';
import type { NativeCapabilityDescriptor } from '../../core/capabilities/native-capability.js';
import type {
  CancelResult,
  CommonCapabilityRequest,
  LlmProvider,
  NativeCapabilityRequest,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
  RuntimeAvailability,
} from '../../core/providers/provider.js';

const NATIVE_OK: NativeCapabilityDescriptor = {
  id: 'fake-native-capability',
  description: 'Deterministic native capability for testing both extension paths.',
  inputSchema: z.object({ ok: z.boolean() }),
  accessMode: 'read-only',
  supportsBackground: true,
  supportsCancellation: true,
  resultType: 'json',
  stability: 'stable',
  redactionGuaranteed: true,
};

const NATIVE_WRITE: NativeCapabilityDescriptor = {
  id: 'fake-native-write',
  description: 'Write-capable native capability; access mode is declared, not inferred.',
  accessMode: 'workspace-write',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'experimental',
  redactionGuaranteed: true,
};

const NATIVE_UNAVAILABLE: NativeCapabilityDescriptor = {
  id: 'fake-native-unavailable',
  description: 'Advertised but its runtime requirement is unmet; fails transparently.',
  accessMode: 'read-only',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'experimental',
  redactionGuaranteed: true,
  runtimeRequirements: { requiresSpecificCliVersion: '99.0.0' },
};

const NATIVE_NEEDS_GIT: NativeCapabilityDescriptor = {
  id: 'fake-native-needs-git',
  description: 'Requires a git repository in the execution context.',
  accessMode: 'read-only',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'stable',
  redactionGuaranteed: true,
  runtimeRequirements: { requiresGitRepository: true },
};

const NATIVE_UNREDACTABLE: NativeCapabilityDescriptor = {
  id: 'fake-native-unredactable',
  description: 'Its runtime controls serialization; redaction cannot be guaranteed.',
  accessMode: 'read-only',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'experimental',
  redactionGuaranteed: false,
};

/**
 * Deterministic in-process provider used to prove both the common and native
 * extension paths without any live LLM credentials (FR-032, FR-061).
 */
export class FakeProvider implements LlmProvider {
  readonly id = 'fake';
  readonly auth = { kind: 'session' as const };

  private readonly capabilities: ProviderCapabilities = {
    common: ['review', 'challenge'],
    native: [NATIVE_OK, NATIVE_WRITE, NATIVE_UNAVAILABLE, NATIVE_NEEDS_GIT, NATIVE_UNREDACTABLE],
  };

  getCapabilities(): ProviderCapabilities {
    return this.capabilities;
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { providerId: this.id, available: true };
  }

  async getRuntimeAvailability(): Promise<RuntimeAvailability> {
    // The "unavailable" descriptor is advertised statically but its runtime
    // requirement (CLI 99.0.0) is unmet, so discovery must not surface it.
    return { nativeUnavailable: [NATIVE_UNAVAILABLE.id] };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    if (!this.capabilities.common.includes(req.type)) {
      throw new OrchestratorError(
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Provider '${this.id}' does not support common capability '${req.type}'`,
      );
    }
    return {
      // Defense in depth: a good-citizen provider also redacts its own echo.
      summary: redactText(`${req.type}: ${req.objective}`),
      findings: [
        { severity: 'low', category: 'maintainability', message: 'fake finding' },
      ],
    };
  }

  async executeNative(req: NativeCapabilityRequest): Promise<ProviderResponse> {
    const descriptor = this.capabilities.native.find((c) => c.id === req.capabilityId);
    if (!descriptor) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
        `Unknown native capability '${req.capabilityId}'`,
      );
    }
    if (descriptor.id === NATIVE_UNAVAILABLE.id) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE',
        `Native capability '${descriptor.id}' is not available in this runtime`,
      );
    }
    const input = validateNativeInput(descriptor, req.input);
    return {
      summary: `native ${descriptor.id} ok`,
      nativeResult: { capability: descriptor.id, echo: input },
      providerStatus: { phase: 'done' },
    };
  }

  async cancel(_taskId: string): Promise<CancelResult> {
    return { outcome: 'accepted' };
  }
}
