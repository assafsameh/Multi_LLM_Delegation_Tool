import type { AccessMode, CapabilityType, ExecutionMode } from '../capabilities/types.js';
import type { OrchestratorErrorJSON } from '../errors/orchestrator-error.js';
import type { NativeExecContext } from '../providers/native-dispatcher.js';
import type { ExecutionIdentity, OrchestratorResult } from '../results/result.js';

export type WorkflowStatus =
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'timed_out'
  | 'cancelled'
  // Live transitional state during an explicit resume (interrupted → resuming → running → terminal).
  | 'resuming'
  // Recovery-only: set by durable startup recovery, never by the live engine.
  | 'interrupted';

export type StepStatus =
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  // Recovery-only: a step that was mid-flight when the host lifecycle ended.
  | 'interrupted';

/** Resume safety classification for a single step (Safe Mid-Workflow Resume V1). */
export type StepResumability = 'restartable' | 'skip-if-completed' | 'manual-review' | 'never-resume';
export type StepIdempotency = 'idempotent' | 'non-idempotent' | 'unknown';
export type StepWriteBehavior = 'read-only' | 'workspace-write' | 'external-side-effect';

export interface WorkflowStepResumePolicy {
  resumability: StepResumability;
  idempotency: StepIdempotency;
  writeBehavior: StepWriteBehavior;
}

/** Frozen vocabulary of structured skip reasons (Workflow V1). */
export type SkipReason =
  | 'capability-unavailable'
  | 'write-not-authorized'
  | 'provider-unavailable'
  | 'workflow-cancelled'
  | 'timeout-budget-exhausted';

export const SKIP_REASONS: readonly SkipReason[] = [
  'capability-unavailable',
  'write-not-authorized',
  'provider-unavailable',
  'workflow-cancelled',
  'timeout-budget-exhausted',
];

export const WORKFLOW_STATUSES: readonly WorkflowStatus[] = [
  'completed', 'failed', 'stopped', 'timed_out', 'cancelled', 'resuming', 'interrupted',
];

export const STEP_STATUSES: readonly StepStatus[] = [
  'completed',
  'skipped',
  'failed',
  'cancelled',
  'timed_out',
  'interrupted',
];

/** What a step sends to its capability, derived from accumulated workflow context. */
export interface StepInput {
  objective?: string;
  input?: unknown;
  nativeContext?: unknown;
}

/** Capabilities actually available on the selected provider (from discovery, ids only). */
export interface AvailableCapabilities {
  common: string[];
  native: string[];
}

export interface ResolvedCapability {
  capabilityType: CapabilityType;
  capabilityId: string;
}

export interface WorkflowStep {
  id: string;
  /** 'capability' (default) runs a provider capability; 'verification' runs deterministic checks. */
  kind?: 'capability' | 'verification';
  capabilityType: CapabilityType;
  capabilityId: string;
  /** Access this step needs; default read-only. Write requires workflow authorization. */
  accessMode?: AccessMode;
  /** If the capability is unavailable or access insufficient: skip when true, fail when false. */
  optional?: boolean;
  /**
   * Optional: pick the effective capability from what the provider actually offers (by id,
   * never by provider name). Returns undefined when no supported capability exists. Enables
   * provider-agnostic steps like "apply a fix using whatever write capability this provider has".
   */
  resolveCapability?(available: AvailableCapabilities): ResolvedCapability | undefined;
  /** Pure: derive the step request from accumulated context. Optional for verification steps. */
  prepare?(ctx: WorkflowContext): StepInput;
  /** Pure: fold the step result back into context for later steps. */
  interpret?(result: OrchestratorResult, ctx: WorkflowContext): void;
  /** Explicit resume safety classification. When omitted, derived conservatively from accessMode/kind. */
  resume?: WorkflowStepResumePolicy;
}

export interface WorkflowDefinition {
  id: string;
  description: string;
  steps: WorkflowStep[];
  defaultAccessMode?: AccessMode;
  /** Definition version; bump on any resume-incompatible change. Defaults to 1. */
  version?: number;
}

export interface WorkflowContext {
  workflowId: string;
  /** Opaque id identifying this workflow run, carried to providers for session affinity. */
  workflowRunId: string;
  providerId: string;
  objective: string;
  authorizedAccess: AccessMode;
  executionMode: ExecutionMode;
  data: Record<string, unknown>;
  stepResults: StepResult[];
}

export interface WorkflowVerificationRequest {
  required?: boolean;
  commands?: string[];
  continueAfterFailure?: boolean;
  perCommandTimeoutMs?: number;
}

export interface WorkflowRequest {
  workflowId: string;
  providerId: string;
  objective: string;
  accessMode?: AccessMode;
  executionMode?: ExecutionMode;
  timeoutMs?: number;
  allowUnredacted?: boolean;
  execContext?: NativeExecContext;
  verification?: WorkflowVerificationRequest;
  /** Explicit run id (retry reuses a pre-created run id); generated when omitted. */
  workflowRunId?: string;
  /** Attempt number (1 for a first run, N+1 for a retry). */
  attempt?: number;
  /** Links a retry to the run it re-attempts. */
  retryOfWorkflowRunId?: string;
  /** Present only for resume: continue an existing run from a given step. */
  resumeFrom?: {
    fromStepId: string;
    reasonCode: import('./resume/resume-types.js').ResumeReasonCode;
    preserved: import('../persistence/records.js').PersistedWorkflowStep[];
    seededData: Record<string, unknown>;
    ownerId: string;
  };
}

export interface StepResult {
  stepId: string;
  capabilityType: CapabilityType;
  capabilityId: string;
  status: StepStatus;
  summary?: string;
  skipReason?: SkipReason;
  error?: OrchestratorErrorJSON;
}

export interface WorkflowResult {
  workflowId: string;
  /** Opaque id of this run (durable persistence + retry lineage). */
  workflowRunId: string;
  provider: string;
  status: WorkflowStatus;
  steps: StepResult[];
  summary: string;
  /** Workflow-specific interpretation outputs (e.g. Rescue verification evidence). */
  outputs?: Record<string, unknown>;
  metadata: {
    execution: ExecutionIdentity;
    durationMs: number;
    advisory: true;
  };
}
