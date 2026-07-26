import type { OrchestratorConfig } from '../config/config-schema.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';
import type { LlmProvider, ProviderAuth } from '../providers/provider.js';
import type { NativeCapabilityDescriptor, NativeRuntimeRequirements } from './native-capability.js';
import type { CommonCapabilityId, AccessMode, Stability } from './types.js';

export interface DiscoveryOptions {
  config?: OrchestratorConfig;
}

/** A single native capability as advertised by discovery. */
export interface NativeCapabilityView {
  id: string;
  description: string;
  stability: Stability;
  accessMode: AccessMode;
  supportsBackground: boolean;
  supportsCancellation: boolean;
  redactionGuaranteed: boolean;
  runtimeRequirements?: NativeRuntimeRequirements;
}

/** Discovery result for one provider (runtime/config aware). */
export interface ProviderDiscovery {
  id: string;
  enabled: boolean;
  available: boolean;
  reason?: string;
  common: CommonCapabilityId[];
  native: NativeCapabilityView[];
  auth?: ProviderAuth;
}

function toView(descriptor: NativeCapabilityDescriptor): NativeCapabilityView {
  const view: NativeCapabilityView = {
    id: descriptor.id,
    description: descriptor.description,
    stability: descriptor.stability,
    accessMode: descriptor.accessMode,
    supportsBackground: descriptor.supportsBackground,
    supportsCancellation: descriptor.supportsCancellation,
    redactionGuaranteed: descriptor.redactionGuaranteed,
  };
  if (descriptor.runtimeRequirements) view.runtimeRequirements = descriptor.runtimeRequirements;
  return view;
}

/**
 * Runtime- and configuration-aware capability discovery (FR-013). Common and native
 * capabilities are kept separate; only capabilities actually available are advertised.
 */
export class CapabilityDiscovery {
  private readonly config?: OrchestratorConfig;

  constructor(
    private readonly registry: ProviderRegistry,
    options: DiscoveryOptions = {},
  ) {
    if (options.config) this.config = options.config;
  }

  async discoverAll(): Promise<ProviderDiscovery[]> {
    return Promise.all(this.registry.list().map((p) => this.describe(p)));
  }

  async discoverProvider(id: string): Promise<ProviderDiscovery> {
    const provider = this.registry.get(id);
    if (!provider) {
      throw new OrchestratorError('PROVIDER_NOT_FOUND', `Unknown provider '${id}'`);
    }
    return this.describe(provider);
  }

  private async describe(provider: LlmProvider): Promise<ProviderDiscovery> {
    const enabled = this.registry.isEnabled(provider.id);
    // Disabled or unhealthy providers advertise nothing — capabilities are not
    // available (FR-014). The provider itself is still listed with its state.
    if (!enabled) {
      return {
        id: provider.id,
        enabled: false,
        available: false,
        common: [],
        native: [],
        ...(provider.auth ? { auth: provider.auth } : {}),
      };
    }

    const health = await provider.healthCheck();
    if (!health.available) {
      return {
        id: provider.id,
        enabled: true,
        available: false,
        common: [],
        native: [],
        ...(health.reason !== undefined ? { reason: health.reason } : {}),
        ...(provider.auth ? { auth: provider.auth } : {}),
      };
    }

    const availability = (await provider.getRuntimeAvailability?.()) ?? {};
    const commonUnavailable = new Set(availability.commonUnavailable ?? []);
    const nativeUnavailable = new Set(availability.nativeUnavailable ?? []);
    const caps = provider.getCapabilities();

    return {
      id: provider.id,
      enabled: true,
      available: true,
      common: caps.common.filter((c) => !commonUnavailable.has(c)),
      native: caps.native
        .filter((d) => !nativeUnavailable.has(d.id) && this.nativeEnabled(provider.id, d.id))
        .map(toView),
      ...(provider.auth ? { auth: provider.auth } : {}),
    };
  }

  private nativeEnabled(providerId: string, capabilityId: string): boolean {
    return this.config?.nativeCapabilities?.[providerId]?.[capabilityId]?.enabled !== false;
  }
}
