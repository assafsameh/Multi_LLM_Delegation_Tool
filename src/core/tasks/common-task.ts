import type {
  AccessMode,
  CommonCapabilityId,
  ExecutionMode,
} from '../capabilities/types.js';
import type { TaskContext } from '../providers/provider.js';

/** Portable common-capability task — no provider-specific fields (FR-020). */
export interface CommonTask {
  id: string;
  kind: 'common';
  type: CommonCapabilityId;
  providerId: string;
  objective: string;
  context: TaskContext;
  executionMode: ExecutionMode;
  accessMode: AccessMode;
  timeoutMs: number;
}
