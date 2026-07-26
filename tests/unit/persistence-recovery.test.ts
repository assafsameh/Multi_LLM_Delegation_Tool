import { describe, it, expect } from 'vitest';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { recoverInterrupted } from '../../src/core/persistence/recovery.js';
import { InMemoryTaskStore } from '../../src/core/tasks/task-store.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { TaskRecord } from '../../src/core/tasks/task-status.js';
import type { CommonTask } from '../../src/core/tasks/common-task.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

function taskRecord(id: string, status: TaskRecord['status']): TaskRecord {
  const task: CommonTask = {
    kind: 'common',
    id,
    type: 'delegate',
    providerId: 'codex',
    objective: 'x',
    context: { objective: 'x' },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
  return { task, status, createdAt: Date.now() };
}

describe('recoverInterrupted — workflow runs', () => {
  it('reclassifies a running run as interrupted with host-restarted reason', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(makeRun({ workflowRunId: 'r1', status: 'running', currentStepId: 'propose' }));
    const summary = recoverInterrupted({ runStore });
    const r = runStore.getRun('r1')!;
    expect(r.status).toBe('interrupted');
    expect(r.interruptionReason).toBe('host-restarted');
    expect(summary.runsRecovered).toEqual(['r1']);
  });

  it('reclassifies a running step as interrupted but preserves completed steps and outputs', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(
      makeRun({
        workflowRunId: 'r1',
        status: 'running',
        currentStepId: 'verify-execution',
        output: { verification: 'partially-verified' },
        verificationEvidence: { commands: [{ command: 'node test.js', outcome: 'passed' }] },
        providerSessionMetadata: { providerSessionRef: 'thread-abc', sessionMode: 'resumed-session' },
        steps: [
          makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found bug' }),
          makeStep({ stepId: 'propose', status: 'completed' }),
          makeStep({ stepId: 'verify-execution', status: 'running' }),
        ],
      }),
    );
    recoverInterrupted({ runStore });
    const r = runStore.getRun('r1')!;
    expect(r.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['diagnose', 'completed'],
      ['propose', 'completed'],
      ['verify-execution', 'interrupted'],
    ]);
    expect(r.steps[0]!.summary).toBe('found bug');
    expect(r.output).toEqual({ verification: 'partially-verified' });
    expect(r.verificationEvidence).toBeDefined();
    // Provider session metadata preserved verbatim as opaque data (never reinterpreted).
    expect(r.providerSessionMetadata).toEqual({
      providerSessionRef: 'thread-abc',
      sessionMode: 'resumed-session',
    });
  });

  it('classifies an interrupted running WRITE step as write-outcome-unknown', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(
      makeRun({
        workflowRunId: 'r1',
        status: 'running',
        currentStepId: 'apply',
        steps: [makeStep({ stepId: 'apply', status: 'running', write: true })],
      }),
    );
    recoverInterrupted({ runStore });
    const step = runStore.getRun('r1')!.steps[0]!;
    expect(step.status).toBe('interrupted');
    expect(step.interruptionReason).toBe('write-outcome-unknown');
  });

  it('leaves terminal runs untouched', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(makeRun({ workflowRunId: 'done', status: 'completed' }));
    runStore.createRun(makeRun({ workflowRunId: 'fail', status: 'failed' }));
    const summary = recoverInterrupted({ runStore });
    expect(runStore.getRun('done')!.status).toBe('completed');
    expect(runStore.getRun('fail')!.status).toBe('failed');
    expect(summary.runsRecovered).toEqual([]);
  });

  it('is idempotent — a second recovery does not re-touch or duplicate', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(makeRun({ workflowRunId: 'r1', status: 'running' }));
    const first = recoverInterrupted({ runStore });
    const updatedAt = runStore.getRun('r1')!.updatedAt;
    const second = recoverInterrupted({ runStore });
    expect(first.runsRecovered).toEqual(['r1']);
    expect(second.runsRecovered).toEqual([]);
    expect(runStore.getRun('r1')!.updatedAt).toBe(updatedAt);
  });
});

describe('recoverInterrupted — resume assessment derivation', () => {
  const def: WorkflowDefinition = {
    id: 'w',
    description: 'd',
    version: 1,
    steps: [
      { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate',
        resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
      { id: 'verify', kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution',
        resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
    ],
  };

  it('derives a resume assessment for recovered runs when a definition resolver is supplied', () => {
    const runStore = new InMemoryWorkflowRunStore();
    runStore.createRun(makeRun({
      workflowRunId: 'r',
      workflowId: 'w',
      status: 'running',
      workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def),
      input: { objective: 'go' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed' }),
        makeStep({ stepId: 'verify', status: 'running' }),
      ],
    }));
    const summary = recoverInterrupted({ runStore, resolveDefinition: (id) => (id === 'w' ? def : undefined), now: () => 0 });
    expect(summary.runsRecovered).toContain('r');
    const rec = runStore.getRun('r')!;
    expect(rec.resumeAssessment?.status).toBe('resumable');
  });
});

describe('recoverInterrupted — tasks', () => {
  it('reclassifies non-terminal tasks as interrupted and leaves terminal tasks alone', () => {
    const taskStore = new InMemoryTaskStore();
    taskStore.set(taskRecord('running-1', 'running'));
    taskStore.set(taskRecord('queued-1', 'queued'));
    taskStore.set(taskRecord('done-1', 'completed'));
    const summary = recoverInterrupted({ runStore: new InMemoryWorkflowRunStore(), taskStore });
    expect(taskStore.get('running-1')!.status).toBe('interrupted');
    expect(taskStore.get('queued-1')!.status).toBe('interrupted');
    expect(taskStore.get('done-1')!.status).toBe('completed');
    expect(summary.tasksRecovered.sort()).toEqual(['queued-1', 'running-1']);
  });
});
