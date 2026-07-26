import { loadConfig } from '../core/config/config-loader.js';
import type { OrchestratorConfig } from '../core/config/config-schema.js';

/**
 * Builds host configuration for the `ai-orch` CLI from the environment. Durable SQLite
 * persistence — required for workflow recovery/resume to survive a host restart — is opt-in
 * via `AI_ORCH_DB` (an absolute path). Without it the host stays in-memory (the unchanged
 * default), so the CLI behaves exactly as before when the variable is not set.
 *
 * Provider enablement is owned by the ProviderRegistry (all real providers are registered
 * enabled in bin.ts), NOT by `config.providers`; an empty providers map here therefore does
 * not disable any provider — it only leaves per-provider timeout overrides unset.
 */
export function resolveCliConfig(
  env: NodeJS.ProcessEnv = process.env,
): OrchestratorConfig | undefined {
  const dbPath = env.AI_ORCH_DB?.trim();
  if (!dbPath) return undefined;
  return loadConfig({
    providers: {},
    taskStore: { type: 'sqlite', sqlite: { path: dbPath } },
  });
}
