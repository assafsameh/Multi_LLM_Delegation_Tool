import type { ExecutionMode } from '../capabilities/types.js';

/** Native-capability task — capability-specific input kept off the common task (FR-020). */
export interface NativeTask {
  id: string;
  kind: 'native';
  providerId: string;
  capabilityId: string;
  input: unknown;
  executionMode: ExecutionMode;
  timeoutMs: number;
}
