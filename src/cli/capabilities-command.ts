import type {
  CapabilityDiscovery,
  ProviderDiscovery,
} from '../core/capabilities/capability-discovery.js';
import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';

export type CapabilitiesOutput =
  | { ok: true; providers: ProviderDiscovery[] }
  | { ok: false; error: OrchestratorErrorJSON };

function parseProvider(argv: string[]): string | undefined {
  const idx = argv.indexOf('--provider');
  return idx >= 0 ? argv[idx + 1] : undefined;
}

/**
 * Runs `/ai:capabilities [--provider <id>]`, returning runtime/config-aware discovery
 * results or a typed error envelope (contracts/host-commands.md).
 */
export async function runCapabilitiesCommand(
  argv: string[],
  discovery: CapabilityDiscovery,
): Promise<CapabilitiesOutput> {
  try {
    const providerId = parseProvider(argv);
    const providers = providerId
      ? [await discovery.discoverProvider(providerId)]
      : await discovery.discoverAll();
    return { ok: true, providers };
  } catch (e) {
    if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
    const wrapped = new OrchestratorError(
      'HOST_INTEGRATION_ERROR',
      e instanceof Error ? e.message : 'Unknown host error',
    );
    return { ok: false, error: wrapped.toJSON() };
  }
}
