import type { TaskStatus } from '../capabilities/types.js';
import type { ErrorCode } from '../errors/error-codes.js';
import type { StepStatus, WorkflowStatus } from '../workflows/workflow.js';

/**
 * Durable persistence record model (Durable Task Persistence V1).
 *
 * These are the ONLY shapes written to the durable store. They are plain,
 * fully-serializable JSON — never runtime objects, process handles, abort
 * controllers, closures, or provider clients. Provider session metadata is
 * stored OPAQUELY (the persistence layer never interprets Codex thread ids,
 * Claude session refs, or GLM protocol fields).
 */

/**
 * Durable run status. Adds the in-flight `created`/`running` states (the live engine
 * only emits a terminal `WorkflowStatus` at the end) so a run persisted mid-flight has a
 * truthful status. `interrupted` means execution stopped being observable because the
 * host lifecycle ended before a durable terminal result was recorded; it is set ONLY by
 * startup recovery, never by the live engine/task manager.
 */
export type RunStatus = 'created' | 'running' | WorkflowStatus;
export type PersistedStepStatus = StepStatus | 'running';
export type PersistedTaskStatus = TaskStatus;

/** Why a record was classified `interrupted` during recovery. */
export const RECOVERY_REASONS = ['host-restarted', 'write-outcome-unknown'] as const;
export type RecoveryReason = (typeof RECOVERY_REASONS)[number];

export interface PersistedError {
  code: ErrorCode;
  message: string;
  retriable: boolean;
  details?: unknown;
}

export interface PersistedWorkflowStep {
  stepId: string;
  status: PersistedStepStatus;
  capabilityType?: 'common' | 'native';
  capabilityId?: string;
  taskId?: string;
  attempt: number;
  /** True when this step performs an authorized write (used for write-outcome-unknown recovery). */
  write?: boolean;
  startedAt?: string;
  completedAt?: string;
  summary?: string;
  output?: unknown;
  error?: PersistedError;
  skipReason?: string;
  interruptionReason?: RecoveryReason;
}

export interface PersistedWorkflowRun {
  workflowRunId: string;
  workflowId: string;
  providerId?: string;
  status: RunStatus;
  currentStepId?: string;
  /** Authorized access mode at run start (write authorization must be re-supplied on retry). */
  accessMode?: string;
  /** Validated workflow input reused verbatim on retry. Redacted before storage. */
  input: unknown;
  /** Workflow outputs (e.g. verification verdict). Redacted before storage. */
  output?: unknown;
  steps: PersistedWorkflowStep[];
  verificationEvidence?: unknown;
  /** OPAQUE provider-owned metadata (never interpreted here). Diagnosis only. */
  providerSessionMetadata?: unknown;
  attempt: number;
  retryOfWorkflowRunId?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  interruptionReason?: RecoveryReason;
  /** Definition identity captured at run start (resume compatibility proof). */
  workflowDefinitionVersion?: number;
  workflowDefinitionFingerprint?: string;
  /** Resume bookkeeping (Safe Mid-Workflow Resume V1). */
  resumeAttempt?: number;
  lastResumedAt?: string;
  resumeHistory?: import('../workflows/resume/resume-types.js').ResumeHistoryEntry[];
  resumeAssessment?: import('../workflows/resume/resume-types.js').ResumeAssessment;
  workspaceFingerprint?: import('../workflows/resume/resume-types.js').WorkspaceFingerprint;
  /** Execution lease (single-host double-resume guard). */
  lease?: import('../workflows/resume/resume-types.js').RunLease;
  /** Verification attempt history (fresh evidence per resume; never merged). */
  verificationAttempts?: unknown[];
  activeVerificationAttempt?: number;
  /** Write outcome resolution (operator decision after write-outcome-unknown). */
  resolution?: import('../workflows/resume/resume-types.js').WriteResolution;
}

export interface PersistedTaskRecord {
  taskId: string;
  workflowRunId?: string;
  stepId?: string;
  kind: 'common' | 'native';
  /** Capability id (common type or native capability id). */
  type: string;
  provider: string;
  status: PersistedTaskStatus;
  attempt: number;
  executionMode: string;
  accessMode?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  input?: unknown;
  output?: unknown;
  error?: PersistedError;
  interruptionReason?: RecoveryReason;
}

/** Statuses that are terminal for a persisted run (no recovery reclassification). */
export const TERMINAL_RUN_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  'completed',
  'failed',
  'stopped',
  'timed_out',
  'cancelled',
]);
