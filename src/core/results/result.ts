import type { CapabilityType, TaskStatus } from '../capabilities/types.js';
import type { Finding } from './finding.js';

/** Identity of an execution (FR-019). */
export interface ExecutionIdentity {
  host: string;
  primaryAgent: string;
  provider: string;
  executionToken: string;
  independent: boolean;
}

export interface ResultMetadata {
  execution: ExecutionIdentity;
  durationMs: number;
  providerStatus?: unknown;
  retries?: number;
  advisory: true;
}

/** The common result envelope returned by every capability (FR-021). */
export interface OrchestratorResult {
  taskId: string;
  provider: string;
  capabilityType: CapabilityType;
  capabilityId: string;
  status: TaskStatus;
  summary?: string;
  findings?: Finding[];
  nativeResult?: unknown;
  metadata?: ResultMetadata;
}
