import { describe, it, expect } from 'vitest';
import { resolveInterruptedWrite } from '../../src/core/workflows/resume/resolve-interruption.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

function crashedApply() {
  return makeRun({
    workflowRunId: 'r', workflowId: 'rescue', status: 'interrupted',
    input: { objective: 'fix' },
    steps: [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'interrupted', write: true, interruptionReason: 'write-outcome-unknown' }),
    ],
  });
}

describe('resolveInterruptedWrite', () => {
  it('marks applied with evidence -> apply completed-by-recovery, clears write-outcome-unknown', () => {
    const out = resolveInterruptedWrite(crashedApply(), {
      writeOutcome: 'applied', evidence: ['git diff shows +a+b'], ownerId: 'op', now: () => 0,
    });
    const apply = out.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('completed');
    expect(apply.interruptionReason).toBeUndefined();
    expect(out.status).toBe('interrupted'); // still interrupted overall; now resumable from verify-execution
    expect(out.resolution).toMatchObject({ writeOutcome: 'applied', resolutionSource: 'operator' });
    expect(out.resolution!.resolutionEvidence).toEqual(['git diff shows +a+b']);
  });

  it('rejects applied without evidence', () => {
    expect(() => resolveInterruptedWrite(crashedApply(), { writeOutcome: 'applied', evidence: [], ownerId: 'op', now: () => 0 }))
      .toThrowError(/evidence/i);
  });

  it('marks not-applied -> apply not-applied (skipped), run stays not auto-resumable', () => {
    const out = resolveInterruptedWrite(crashedApply(), { writeOutcome: 'not-applied', evidence: ['no diff'], ownerId: 'op', now: () => 0 });
    const apply = out.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('skipped');
    expect(out.resolution).toMatchObject({ writeOutcome: 'not-applied' });
  });

  it('unknown leaves the run blocked unchanged', () => {
    const out = resolveInterruptedWrite(crashedApply(), { writeOutcome: 'unknown', evidence: [], ownerId: 'op', now: () => 0 });
    expect(out.steps.find((s) => s.stepId === 'apply')!.interruptionReason).toBe('write-outcome-unknown');
    expect(out.resolution).toMatchObject({ writeOutcome: 'unknown' });
  });

  it('rejects a run with no write-outcome-unknown step', () => {
    const run = makeRun({ status: 'interrupted', steps: [makeStep({ stepId: 'diagnose', status: 'completed' })] });
    expect(() => resolveInterruptedWrite(run, { writeOutcome: 'applied', evidence: ['x'], ownerId: 'op', now: () => 0 }))
      .toThrowError(/no interrupted write/i);
  });
});
