import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { AccessMode, CommonCapabilityId } from './types.js';

/** Semantics of a common capability (contracts/common-capability.md). */
export interface CommonCapabilityDefinition {
  id: CommonCapabilityId;
  /** True ⇒ this capability may never modify the workspace (FR-005). */
  readOnly: boolean;
  /** Access mode applied when the caller does not specify one (FR-006). */
  defaultAccessMode: AccessMode;
  /** True ⇒ result claims an independent second opinion; guarded by FR-019. */
  assertsIndependence: boolean;
}

export const COMMON_CAPABILITIES: readonly CommonCapabilityDefinition[] = [
  { id: 'review', readOnly: true, defaultAccessMode: 'read-only', assertsIndependence: true },
  { id: 'challenge', readOnly: true, defaultAccessMode: 'read-only', assertsIndependence: true },
  { id: 'consult', readOnly: true, defaultAccessMode: 'read-only', assertsIndependence: true },
  { id: 'delegate', readOnly: false, defaultAccessMode: 'read-only', assertsIndependence: false },
];

const BY_ID = new Map(COMMON_CAPABILITIES.map((c) => [c.id, c]));

export function getCommonCapability(id: CommonCapabilityId): CommonCapabilityDefinition {
  const def = BY_ID.get(id);
  if (!def) {
    throw new OrchestratorError('INVALID_TASK', `Unknown common capability '${id}'`);
  }
  return def;
}
