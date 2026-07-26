import { describe, it, expect } from 'vitest';
import { RunPersister } from '../../src/core/workflows/run-persister.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';
import type { WorkflowContext } from '../../src/core/workflows/workflow.js';

function ctx(): WorkflowContext {
  return { workflowId: 'rescue', workflowRunId: 'r', providerId: 'p', objective: 'o',
    authorizedAccess: 'read-only', executionMode: 'foreground', data: {}, stepResults: [] };
}

describe('RunPersister resume mode', () => {
  it('reuses the run id, preserves createdAt, increments resumeAttempt, records history', () => {
    const store = new InMemoryWorkflowRunStore();
    const original = makeRun({ workflowRunId: 'r', status: 'interrupted', createdAt: '2026-01-01T00:00:00.000Z',
      steps: [makeStep({ stepId: 'diagnose', status: 'completed' }), makeStep({ stepId: 'verify-execution', status: 'interrupted' })] });
    store.createRun(original);

    const p = RunPersister.forResume(store, {
      run: original, resumeFromStepId: 'verify-execution', reasonCode: 'INTERRUPTED_VERIFICATION_STEP', ownerId: 'ownerA',
    });
    const c = ctx();
    p.beginStep(c, 'verify-execution', 'native', 'verify-execution', false);
    const mid = store.getRun('r')!;
    expect(mid.status).toBe('running');
    expect(mid.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(mid.resumeAttempt).toBe(1);
    expect(mid.lastResumedAt).toBeDefined();
    expect(mid.resumeHistory).toHaveLength(1);
    expect(mid.resumeHistory![0]).toMatchObject({ resumeAttempt: 1, resumeFromStepId: 'verify-execution', ownerId: 'ownerA' });
    // preserved completed step remains completed
    expect(mid.steps.find((s) => s.stepId === 'diagnose')!.status).toBe('completed');
  });

  it('archives prior verification evidence into verificationAttempts and never merges', () => {
    const store = new InMemoryWorkflowRunStore();
    const original = makeRun({ workflowRunId: 'r', status: 'interrupted',
      verificationEvidence: { attempted: true, overallOutcome: 'timed_out', commands: [{ command: 'a', outcome: 'passed', workingDirectory: '.' }] },
      steps: [makeStep({ stepId: 'verify-execution', status: 'interrupted' })] });
    store.createRun(original);
    const p = RunPersister.forResume(store, { run: original, resumeFromStepId: 'verify-execution', reasonCode: 'INTERRUPTED_VERIFICATION_STEP', ownerId: 'o' });
    p.captureEvidence({ attempted: true, overallOutcome: 'passed', commands: [{ command: 'a', outcome: 'passed', workingDirectory: '.' }] });
    const run = store.getRun('r')!;
    expect(run.verificationAttempts).toHaveLength(1); // the OLD evidence archived
    expect((run.verificationEvidence as { overallOutcome: string }).overallOutcome).toBe('passed'); // NEW authoritative
  });
});
