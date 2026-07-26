import { describe, it, expect } from 'vitest';
import { buildResumePlan } from '../../src/core/workflows/resume/resume-planner.js';
import { assessResume } from '../../src/core/workflows/resume/resume-assessment.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

const def: WorkflowDefinition = {
  id: 'rescue', description: 'd', version: 1,
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'propose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'apply', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write', optional: true,
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' } },
    { id: 'verify-execution', kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution' },
    { id: 'verify-review', capabilityType: 'common', capabilityId: 'review' },
  ],
};

describe('buildResumePlan', () => {
  it('partitions preserved / restarted / remaining and uses new-session strategy', () => {
    const run = makeRun({
      workflowRunId: 'r1', workflowId: 'rescue', status: 'interrupted',
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def), workflowDefinitionVersion: 1,
      input: { objective: 'fix' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed' }),
        makeStep({ stepId: 'propose', status: 'completed' }),
        makeStep({ stepId: 'apply', status: 'skipped' }),
        makeStep({ stepId: 'verify-execution', status: 'interrupted' }),
      ],
    });
    const assessment = assessResume(run, def, { now: () => 0 });
    const plan = buildResumePlan(run, def, assessment, { now: () => 0 });
    expect(plan.resumeFromStepId).toBe('verify-execution');
    expect(plan.preservedStepIds).toEqual(['diagnose', 'propose', 'apply']);
    expect(plan.restartedStepIds).toEqual(['verify-execution']);
    expect(plan.remainingStepIds).toEqual(['verify-review']);
    expect(plan.requiredAccessMode).toBe('read-only');
    expect(plan.providerSessionStrategy).toBe('new-session');
    expect(plan.reasonCode).toBe('INTERRUPTED_VERIFICATION_STEP');
  });

  it('throws for a non-resumable assessment', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'completed' });
    const assessment = assessResume(run, def, { now: () => 0 });
    expect(() => buildResumePlan(run, def, assessment, { now: () => 0 })).toThrowError(/not resumable/i);
  });
});
