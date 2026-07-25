import { OrchestratorError } from '../errors/orchestrator-error.js';
import { ConfigSchema, type OrchestratorConfig } from './config-schema.js';

/**
 * Validates and normalizes raw configuration, applying defaults (FR-031).
 * Throws INVALID_CONFIGURATION on any schema violation.
 */
export function loadConfig(raw: unknown): OrchestratorConfig {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new OrchestratorError(
      'INVALID_CONFIGURATION',
      'Configuration failed validation',
      parsed.error.issues,
    );
  }
  return parsed.data;
}
