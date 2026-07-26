import { createHash } from 'node:crypto';
import type { WorkflowDefinition } from '../workflow.js';
import { resolveStepResumePolicy } from './step-resume-policy.js';

/**
 * Deterministic fingerprint over the resume-relevant STRUCTURE of a workflow definition:
 * version, ordered step ids, capability requirements, access modes, kind, optionality, and
 * the resolved resume policy of every step. Non-structural fields (description, prepare/interpret
 * closures) are excluded. Used to prove a definition has not changed incompatibly before resume.
 */
export function computeWorkflowFingerprint(def: WorkflowDefinition): string {
  const canonical = {
    id: def.id,
    version: def.version ?? 1,
    steps: def.steps.map((s) => ({
      id: s.id,
      kind: s.kind ?? 'capability',
      capabilityType: s.capabilityType,
      capabilityId: s.capabilityId,
      accessMode: s.accessMode ?? 'read-only',
      optional: s.optional === true,
      resume: resolveStepResumePolicy(s),
    })),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
