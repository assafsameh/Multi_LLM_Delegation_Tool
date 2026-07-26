import type { AccessMode } from '../../capabilities/types.js';

export type ResumeStatus = 'resumable' | 'not-resumable' | 'requires-review';

/** Deterministic reason codes for a resume assessment. */
export type ResumeReasonCode =
  | 'SAFE_NEXT_STEP'
  | 'INTERRUPTED_READ_ONLY_STEP'
  | 'INTERRUPTED_IDEMPOTENT_STEP'
  | 'INTERRUPTED_VERIFICATION_STEP'
  | 'WRITE_OUTCOME_UNKNOWN'
  | 'WORKFLOW_DEFINITION_CHANGED'
  | 'WORKFLOW_VERSION_UNAVAILABLE'
  | 'INPUT_UNAVAILABLE'
  | 'PERSISTED_STATE_INCONSISTENT'
  | 'PROVIDER_SESSION_STALE'
  | 'AUTHORIZATION_REQUIRED'
  | 'STEP_NOT_RESUMABLE'
  | 'TERMINAL_RUN'
  | 'ALREADY_ACTIVE';

export interface ResumeAssessment {
  status: ResumeStatus;
  resumeFromStepId?: string;
  reasonCode: ResumeReasonCode;
  details?: string[];
  requiresWriteAuthorization: boolean;
  providerSessionReuseAllowed: boolean;
  assessedAt: string;
}

export type ProviderSessionStrategy = 'new-session' | 'reuse-session' | 'stateless';

export interface WorkflowResumePlan {
  workflowRunId: string;
  workflowId: string;
  resumeFromStepId: string;
  preservedStepIds: string[];
  restartedStepIds: string[];
  remainingStepIds: string[];
  requiredAccessMode: AccessMode;
  providerSessionStrategy: ProviderSessionStrategy;
  reasonCode: ResumeReasonCode;
  createdAt: string;
}

export interface RunLease {
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
  heartbeatAt: string;
}

export interface ResumeHistoryEntry {
  resumeAttempt: number;
  resumeFromStepId: string;
  reasonCode: ResumeReasonCode;
  ownerId: string;
  resumedAt: string;
}

export type WorkspaceComparison = 'unchanged' | 'changed' | 'unknown';

export interface WorkspaceFingerprint {
  available: boolean;
  gitHead?: string;
  gitDirty?: boolean;
  capturedAt: string;
}

export type WriteOutcome = 'applied' | 'not-applied' | 'unknown';

export interface WriteResolution {
  writeOutcome: WriteOutcome;
  resolutionSource: 'operator';
  resolutionEvidence: string[];
  ownerId: string;
  resolvedAt: string;
}
