import type { ExecutionMode } from '../capabilities/types.js';

export const DEFAULT_FOREGROUND_TIMEOUT_MS = 5 * 60_000;
export const DEFAULT_BACKGROUND_TIMEOUT_MS = 30 * 60_000;

export interface ResolveTimeoutParams {
  executionMode: ExecutionMode;
  /** Level 1: individual task override. */
  taskTimeoutMs?: number | undefined;
  /** Level 2: provider / native-capability override (from config). */
  providerTimeoutMs?: number | undefined;
  /** Level 3: global config timeout for the execution mode. */
  globalTimeoutMs?: number | undefined;
}

/**
 * Resolves the effective task timeout by precedence (FR-036):
 * task → provider/capability → global config → mode default (5min fg / 30min bg).
 */
export function resolveTimeout(params: ResolveTimeoutParams): number {
  const modeDefault =
    params.executionMode === 'background'
      ? DEFAULT_BACKGROUND_TIMEOUT_MS
      : DEFAULT_FOREGROUND_TIMEOUT_MS;
  return params.taskTimeoutMs ?? params.providerTimeoutMs ?? params.globalTimeoutMs ?? modeDefault;
}
