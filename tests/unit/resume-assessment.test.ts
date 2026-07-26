import { describe, it, expect } from 'vitest';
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
const fp = computeWorkflowFingerprint(def);
const runBase = () => makeRun({ workflowId: 'rescue', status: 'interrupted', workflowDefinitionFingerprint: fp, workflowDefinitionVersion: 1, input: { objective: 'fix it' } });

describe('assessResume', () => {
  it('resumes from an interrupted verification step', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'skipped' }),
      makeStep({ stepId: 'verify-execution', status: 'interrupted', interruptionReason: 'host-restarted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('verify-execution');
    expect(a.reasonCode).toBe('INTERRUPTED_VERIFICATION_STEP');
    expect(a.requiresWriteAuthorization).toBe(false);
    expect(a.providerSessionReuseAllowed).toBe(false);
  });

  it('reuses completed diagnose and resumes from an interrupted read-only propose', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'interrupted', interruptionReason: 'host-restarted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('propose');
    expect(a.reasonCode).toBe('INTERRUPTED_READ_ONLY_STEP');
    expect(a.requiresWriteAuthorization).toBe(true); // apply still ahead
  });

  it('blocks an interrupted write with write-outcome-unknown as requires-review', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'interrupted', write: true, interruptionReason: 'write-outcome-unknown' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('requires-review');
    expect(a.reasonCode).toBe('WRITE_OUTCOME_UNKNOWN');
  });

  it('reuses a completed apply and resumes from verify-execution', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'completed', write: true }),
      makeStep({ stepId: 'verify-execution', status: 'interrupted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('verify-execution');
    expect(a.requiresWriteAuthorization).toBe(false); // no write ahead
  });

  it('rejects a terminal run', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'completed', workflowDefinitionFingerprint: fp });
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'TERMINAL_RUN' });
  });

  it('rejects a live/running run as already active', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'running', workflowDefinitionFingerprint: fp });
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'ALREADY_ACTIVE' });
  });

  it('rejects a changed definition fingerprint', () => {
    const run = runBase();
    run.workflowDefinitionFingerprint = 'stale';
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'WORKFLOW_DEFINITION_CHANGED' });
  });

  it('rejects a run with no persisted fingerprint (pre-migration)', () => {
    const run = runBase();
    delete (run as { workflowDefinitionFingerprint?: string }).workflowDefinitionFingerprint;
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'WORKFLOW_VERSION_UNAVAILABLE' });
  });

  it('rejects missing input objective', () => {
    const run = runBase();
    run.input = {};
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'INPUT_UNAVAILABLE' });
  });

  it('rejects inconsistent persisted step order (not a prefix of the definition)', () => {
    const run = runBase();
    run.steps = [makeStep({ stepId: 'propose', status: 'completed' }), makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'PERSISTED_STATE_INCONSISTENT' });
  });

  it('rejects unknown idempotency on a non-read-only interrupted step', () => {
    const writeUnknown: WorkflowDefinition = {
      id: 'w', description: 'd', version: 1,
      steps: [{ id: 'x', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write',
        resume: { resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'workspace-write' } }],
    };
    const run = makeRun({ workflowId: 'w', status: 'interrupted', workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: computeWorkflowFingerprint(writeUnknown), input: { objective: 'go' },
      steps: [makeStep({ stepId: 'x', status: 'interrupted' })] });
    expect(assessResume(run, writeUnknown, { now: () => 0 })).toMatchObject({ status: 'requires-review', reasonCode: 'WRITE_OUTCOME_UNKNOWN' });
  });
});
