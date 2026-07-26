import { isWriteAccess } from '../../capabilities/access-policy.js';
import type { WorkflowStep, WorkflowStepResumePolicy } from '../workflow.js';

/**
 * Resolves a step's resume policy. Explicit metadata on the step wins. Otherwise a
 * conservative default is derived: deterministic verification steps are restartable and
 * idempotent (they only read); write steps default to manual-review/non-idempotent; all
 * other (read-only) steps are restartable with UNKNOWN idempotency (never assumed idempotent).
 */
export function resolveStepResumePolicy(step: WorkflowStep): WorkflowStepResumePolicy {
  if (step.resume) return step.resume;
  if (step.kind === 'verification') {
    return { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' };
  }
  if (isWriteAccess(step.accessMode ?? 'read-only')) {
    return { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' };
  }
  return { resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'read-only' };
}
