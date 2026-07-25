import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { LlmProvider } from './provider.js';

interface RegistryEntry {
  provider: LlmProvider;
  enabled: boolean;
}

export interface RegisterOptions {
  enabled?: boolean;
}

/**
 * Central registry of providers (FR-015). Adding a provider requires only a
 * `register()` call — no changes to common logic (FR-017). The registry never
 * branches on provider identity beyond id lookup.
 */
export class ProviderRegistry {
  private readonly entries = new Map<string, RegistryEntry>();

  register(provider: LlmProvider, options: RegisterOptions = {}): void {
    if (this.entries.has(provider.id)) {
      throw new OrchestratorError(
        'INVALID_CONFIGURATION',
        `Provider '${provider.id}' is already registered`,
      );
    }
    this.entries.set(provider.id, { provider, enabled: options.enabled ?? true });
  }

  get(id: string): LlmProvider | undefined {
    return this.entries.get(id)?.provider;
  }

  isEnabled(id: string): boolean {
    return this.entries.get(id)?.enabled ?? false;
  }

  list(): LlmProvider[] {
    return [...this.entries.values()].map((e) => e.provider);
  }

  listEnabled(): LlmProvider[] {
    return [...this.entries.values()].filter((e) => e.enabled).map((e) => e.provider);
  }

  /** Resolve a provider that must exist and be enabled, else a typed error. */
  require(id: string): LlmProvider {
    const entry = this.entries.get(id);
    if (!entry) {
      throw new OrchestratorError('PROVIDER_NOT_FOUND', `Unknown provider '${id}'`);
    }
    if (!entry.enabled) {
      throw new OrchestratorError('PROVIDER_DISABLED', `Provider '${id}' is disabled`);
    }
    return entry.provider;
  }
}
