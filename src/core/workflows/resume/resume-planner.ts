import { isWriteAccess } from '../../capabilities/access-policy.js';
import { OrchestratorError } from '../../errors/orchestrator-error.js';
import { isoAt } from '../../persistence/serialization.js';
import type { PersistedWorkflowRun } from '../../persistence/records.js';
import type { AccessMode } from '../../capabilities/types.js';
import type { WorkflowDefinition } from '../workflow.js';
import type { ResumeAssessment, WorkflowResumePlan } from './resume-types.js';

export interface BuildResumePlanOptions {
  now?: () => number;
}

/**
 * Builds a deterministic, inspectable resume plan from a RESUMABLE assessment. The plan is
 * re-validated (assessment recomputed) immediately before execution to avoid stale decisions.
 * Provider session strategy is always `new-session` in V1 (conservative).
 */
export function buildResumePlan(
  run: PersistedWorkflowRun,
  def: WorkflowDefinition,
  assessment: ResumeAssessment,
  opts: BuildResumePlanOptions = {},
): WorkflowResumePlan {
  if (assessment.status !== 'resumable' || !assessment.resumeFromStepId) {
    throw new OrchestratorError(
      'WORKFLOW_NOT_RESUMABLE',
      `Run '${run.workflowRunId}' is not resumable (${assessment.status}: ${assessment.reasonCode})`,
    );
  }
  const ids = def.steps.map((s) => s.id);
  const idx = ids.indexOf(assessment.resumeFromStepId);
  const preservedStepIds = ids.slice(0, idx);
  const restartedStepIds = [assessment.resumeFromStepId];
  const remainingStepIds = ids.slice(idx + 1);
  const requiredAccessMode: AccessMode = def.steps
    .slice(idx)
    .some((s) => isWriteAccess(s.accessMode ?? 'read-only'))
    ? 'workspace-write'
    : 'read-only';

  return {
    workflowRunId: run.workflowRunId,
    workflowId: run.workflowId,
    resumeFromStepId: assessment.resumeFromStepId,
    preservedStepIds,
    restartedStepIds,
    remainingStepIds,
    requiredAccessMode,
    providerSessionStrategy: 'new-session',
    reasonCode: assessment.reasonCode,
    createdAt: isoAt((opts.now ?? Date.now)()),
  };
}
