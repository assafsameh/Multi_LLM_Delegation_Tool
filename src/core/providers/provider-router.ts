import { OrchestratorError } from '../errors/orchestrator-error.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderResponse,
} from './provider.js';

/**
 * Routes a common capability request to a provider (FR-016). Contains no
 * provider-name branching — it health-checks, then delegates to the provider's
 * own `executeCommon`.
 */
export class ProviderRouter {
  async dispatchCommon(
    provider: LlmProvider,
    req: CommonCapabilityRequest,
  ): Promise<ProviderResponse> {
    const health = await provider.healthCheck();
    if (!health.available) {
      throw new OrchestratorError(
        'PROVIDER_UNAVAILABLE',
        `Provider '${provider.id}' is unavailable${health.reason ? `: ${health.reason}` : ''}`,
      );
    }
    return provider.executeCommon(req);
  }
}
