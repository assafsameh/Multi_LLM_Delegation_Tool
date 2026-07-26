import { isWriteAccess } from '../../capabilities/access-policy.js';
import { TERMINAL_RUN_STATUSES, type PersistedWorkflowRun } from '../../persistence/records.js';
import { isoAt } from '../../persistence/serialization.js';
import type { WorkflowDefinition } from '../workflow.js';
import { computeWorkflowFingerprint } from './workflow-fingerprint.js';
import { resolveStepResumePolicy } from './step-resume-policy.js';
import type { ResumeAssessment, ResumeReasonCode, ResumeStatus } from './resume-types.js';

export interface AssessResumeOptions {
  now?: () => number;
}

/** Statuses that mean the run is still actively owned/executing. */
const LIVE_STATUSES = new Set(['created', 'running', 'resuming']);

/**
 * Deterministically assesses whether an interrupted run may be resumed. Pure: reads only the
 * persisted run + current definition; never consults a provider or LLM. See plan §4–§6.
 */
export function assessResume(
  run: PersistedWorkflowRun,
  def: WorkflowDefinition,
  opts: AssessResumeOptions = {},
): ResumeAssessment {
  const assessedAt = isoAt((opts.now ?? Date.now)());
  const build = (status: ResumeStatus, reasonCode: ResumeReasonCode, extra: Partial<ResumeAssessment> = {}): ResumeAssessment => ({
    status,
    reasonCode,
    requiresWriteAuthorization: false,
    providerSessionReuseAllowed: false, // V1: always a new session.
    assessedAt,
    ...extra,
  });

  if (TERMINAL_RUN_STATUSES.has(run.status)) return build('not-resumable', 'TERMINAL_RUN');
  if (LIVE_STATUSES.has(run.status)) return build('not-resumable', 'ALREADY_ACTIVE');
  // Only 'interrupted' remains.

  if (!run.workflowDefinitionFingerprint) return build('not-resumable', 'WORKFLOW_VERSION_UNAVAILABLE');
  if (run.workflowDefinitionFingerprint !== computeWorkflowFingerprint(def)) {
    return build('not-resumable', 'WORKFLOW_DEFINITION_CHANGED');
  }

  const objective = (run.input as { objective?: unknown } | undefined)?.objective;
  if (typeof objective !== 'string' || objective.trim() === '') return build('not-resumable', 'INPUT_UNAVAILABLE');

  // Persisted steps must be a prefix of the definition's step order.
  const defIds = def.steps.map((s) => s.id);
  for (let i = 0; i < run.steps.length; i++) {
    if (run.steps[i]!.stepId !== defIds[i]) return build('not-resumable', 'PERSISTED_STATE_INCONSISTENT');
  }

  // Any write with unknown outcome blocks the whole run regardless of everything else.
  if (run.steps.some((s) => s.interruptionReason === 'write-outcome-unknown')) {
    return build('requires-review', 'WRITE_OUTCOME_UNKNOWN', {
      details: ['An interrupted write step has an unknown outcome; resolve it before resuming.'],
    });
  }

  const settled = new Set(run.steps.filter((s) => s.status === 'completed' || s.status === 'skipped').map((s) => s.stepId));
  const resumeStep = def.steps.find((s) => !settled.has(s.id));
  if (!resumeStep) return build('not-resumable', 'PERSISTED_STATE_INCONSISTENT', { details: ['No unsettled step to resume.'] });

  const policy = resolveStepResumePolicy(resumeStep);
  const requiresWriteAuthorization = def.steps.some(
    (s) => !settled.has(s.id) && isWriteAccess(s.accessMode ?? 'read-only'),
  );

  if (policy.resumability === 'never-resume') return build('not-resumable', 'STEP_NOT_RESUMABLE', { requiresWriteAuthorization });
  if (policy.resumability === 'manual-review') {
    return build('requires-review', 'STEP_NOT_RESUMABLE', { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
  }
  if (policy.writeBehavior !== 'read-only' && policy.idempotency !== 'idempotent') {
    return build('requires-review', 'WRITE_OUTCOME_UNKNOWN', { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
  }

  const persistedStep = run.steps.find((s) => s.stepId === resumeStep.id);
  const wasInterrupted = persistedStep?.status === 'interrupted';
  const reason: ResumeReasonCode = !wasInterrupted
    ? 'SAFE_NEXT_STEP'
    : resumeStep.kind === 'verification'
      ? 'INTERRUPTED_VERIFICATION_STEP'
      : policy.idempotency === 'idempotent'
        ? 'INTERRUPTED_IDEMPOTENT_STEP'
        : 'INTERRUPTED_READ_ONLY_STEP';

  return build('resumable', reason, { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
}
