import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { CommonCapabilityDefinition } from './capability-registry.js';
import type { AccessMode } from './types.js';

/** Resolves the effective access mode, defaulting to the capability's default (FR-006). */
export function resolveAccessMode(
  def: CommonCapabilityDefinition,
  requested?: AccessMode,
): AccessMode {
  return requested ?? def.defaultAccessMode;
}

/**
 * Enforces access safety before dispatch: a read-only capability may never run with a
 * write access mode (FR-005). Write access is only ever reached via an explicit,
 * non-read-only capability request (FR-006) — it is never inferred.
 */
export function assertAccessAllowed(
  def: CommonCapabilityDefinition,
  accessMode: AccessMode,
): void {
  if (def.readOnly && accessMode !== 'read-only') {
    throw new OrchestratorError(
      'INVALID_TASK',
      `Capability '${def.id}' is read-only and cannot run with access mode '${accessMode}'`,
    );
  }
}

/** Whether an access mode may modify the workspace. */
export function isWriteAccess(accessMode: AccessMode): boolean {
  return accessMode !== 'read-only';
}
