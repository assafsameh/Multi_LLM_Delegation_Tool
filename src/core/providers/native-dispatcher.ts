import { isWriteAccess } from '../capabilities/access-policy.js';
import { validateNativeInput } from '../capabilities/native-capability.js';
import type {
  NativeCapabilityDescriptor,
  NativeRuntimeRequirements,
} from '../capabilities/native-capability.js';
import type { OrchestratorConfig } from '../config/config-schema.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { ProviderRegistry } from './provider-registry.js';
import type { LlmProvider } from './provider.js';

/** Conditions the host/orchestrator can attest for native runtime requirements. */
export interface NativeExecContext {
  hasGitRepository?: boolean;
  hasWorkspace?: boolean;
  hasHostContext?: boolean;
  hasSession?: boolean;
  authenticated?: boolean;
  cliVersion?: string;
}

export interface NativeValidationInput {
  providerId: string;
  capabilityId: string;
  input?: unknown;
  allowWrite?: boolean;
  execContext?: NativeExecContext;
}

export interface ValidatedNative {
  provider: LlmProvider;
  descriptor: NativeCapabilityDescriptor;
  input: unknown;
}

function checkRuntimeRequirements(
  descriptor: NativeCapabilityDescriptor,
  ctx: NativeExecContext,
): void {
  const reqs: NativeRuntimeRequirements | undefined = descriptor.runtimeRequirements;
  if (!reqs) return;
  const missing = (what: string): never => {
    throw new OrchestratorError(
      'PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING',
      `Native capability '${descriptor.id}' requires ${what}`,
    );
  };
  if (reqs.requiresGitRepository && !ctx.hasGitRepository) missing('a git repository');
  if (reqs.requiresWorkspace && !ctx.hasWorkspace) missing('a workspace');
  if (reqs.requiresHostContext && !ctx.hasHostContext) missing('host context');
  if (reqs.requiresSession && !ctx.hasSession) missing('an active session');
  if (reqs.requiresAuthentication && !ctx.authenticated) missing('authentication');
  if (reqs.requiresSpecificCliVersion && ctx.cliVersion !== reqs.requiresSpecificCliVersion) {
    missing(`CLI version ${reqs.requiresSpecificCliVersion}`);
  }
}

/**
 * Runs the ordered native validation pipeline (FR-010): provider exists → enabled →
 * healthy → native supported → capability advertised → config-enabled → runtime-available
 * → runtime requirements → access authorized → input valid. Never emulates.
 */
export class NativeDispatcher {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly config?: OrchestratorConfig,
  ) {}

  async validate(req: NativeValidationInput): Promise<ValidatedNative> {
    const provider = this.registry.get(req.providerId);
    if (!provider) {
      throw new OrchestratorError('PROVIDER_NOT_FOUND', `Unknown provider '${req.providerId}'`);
    }
    if (!this.registry.isEnabled(req.providerId)) {
      throw new OrchestratorError('PROVIDER_DISABLED', `Provider '${req.providerId}' is disabled`);
    }

    const health = await provider.healthCheck();
    if (!health.available) {
      throw new OrchestratorError(
        'PROVIDER_UNAVAILABLE',
        `Provider '${req.providerId}' is unavailable`,
      );
    }

    if (!provider.executeNative) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED',
        `Provider '${req.providerId}' offers no native capabilities`,
      );
    }

    const descriptor = provider.getCapabilities().native.find((d) => d.id === req.capabilityId);
    if (!descriptor) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
        `Unknown native capability '${req.capabilityId}' on provider '${req.providerId}'`,
      );
    }

    if (!this.nativeEnabled(req.providerId, descriptor.id)) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED',
        `Native capability '${descriptor.id}' is disabled in configuration`,
      );
    }

    const availability = (await provider.getRuntimeAvailability?.()) ?? {};
    if (availability.nativeUnavailable?.includes(descriptor.id)) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE',
        `Native capability '${descriptor.id}' is not available in this runtime`,
      );
    }

    checkRuntimeRequirements(descriptor, req.execContext ?? {});

    if (isWriteAccess(descriptor.accessMode) && req.allowWrite !== true) {
      throw new OrchestratorError(
        'INVALID_TASK',
        `Native capability '${descriptor.id}' requires explicit write authorization`,
      );
    }

    const input = validateNativeInput(descriptor, req.input);
    return { provider, descriptor, input };
  }

  private nativeEnabled(providerId: string, capabilityId: string): boolean {
    return this.config?.nativeCapabilities?.[providerId]?.[capabilityId]?.enabled !== false;
  }
}
