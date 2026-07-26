import { describe, it, expect } from 'vitest';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';

const def: WorkflowDefinition = {
  id: 'w', description: 'd', version: 1,
  steps: [
    { id: 'a', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'b', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write',
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' } },
  ],
};

describe('computeWorkflowFingerprint', () => {
  it('is stable across calls', () => {
    expect(computeWorkflowFingerprint(def)).toBe(computeWorkflowFingerprint(def));
  });
  it('changes when step order changes', () => {
    const reordered = { ...def, steps: [def.steps[1]!, def.steps[0]!] };
    expect(computeWorkflowFingerprint(reordered)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('changes when a capability id changes', () => {
    const changed = { ...def, steps: [{ ...def.steps[0]!, capabilityId: 'review' }, def.steps[1]!] };
    expect(computeWorkflowFingerprint(changed)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('changes when a resume policy changes', () => {
    const changed = {
      ...def,
      steps: [def.steps[0]!, { ...def.steps[1]!, resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } as const }],
    };
    expect(computeWorkflowFingerprint(changed)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('ignores non-structural fields like description', () => {
    expect(computeWorkflowFingerprint({ ...def, description: 'different' })).toBe(computeWorkflowFingerprint(def));
  });
});
