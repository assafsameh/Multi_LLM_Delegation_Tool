import { describe, it, expect } from 'vitest';
import { resolveStepResumePolicy } from '../../src/core/workflows/resume/step-resume-policy.js';
import type { WorkflowStep } from '../../src/core/workflows/workflow.js';

const base: WorkflowStep = { id: 's', capabilityType: 'common', capabilityId: 'delegate' };

describe('resolveStepResumePolicy', () => {
  it('uses an explicit policy verbatim when present', () => {
    const step: WorkflowStep = {
      ...base,
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' },
    };
    expect(resolveStepResumePolicy(step)).toEqual(step.resume);
  });

  it('defaults a read-only capability step to restartable/unknown/read-only', () => {
    expect(resolveStepResumePolicy(base)).toEqual({
      resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'read-only',
    });
  });

  it('defaults a verification step to restartable/idempotent/read-only', () => {
    expect(resolveStepResumePolicy({ ...base, kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution' }))
      .toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
  });

  it('defaults a workspace-write step to manual-review/non-idempotent/workspace-write', () => {
    expect(resolveStepResumePolicy({ ...base, accessMode: 'workspace-write' })).toEqual({
      resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write',
    });
  });
});
