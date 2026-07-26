import { describe, it, expect } from 'vitest';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

describe('InMemoryWorkflowRunStore', () => {
  it('creates and reads back a run', () => {
    const store = new InMemoryWorkflowRunStore();
    const run = makeRun({ workflowRunId: 'r1', status: 'running', steps: [makeStep()] });
    store.createRun(run);
    const got = store.getRun('r1');
    expect(got?.workflowRunId).toBe('r1');
    expect(got?.status).toBe('running');
    expect(got?.steps).toHaveLength(1);
  });

  it('returns undefined for an unknown run', () => {
    expect(new InMemoryWorkflowRunStore().getRun('nope')).toBeUndefined();
  });

  it('updates an existing run', () => {
    const store = new InMemoryWorkflowRunStore();
    store.createRun(makeRun({ workflowRunId: 'r1', status: 'running' }));
    store.updateRun(makeRun({ workflowRunId: 'r1', status: 'completed' }));
    expect(store.getRun('r1')?.status).toBe('completed');
  });

  it('stores a defensive copy — external mutation does not corrupt the record', () => {
    const store = new InMemoryWorkflowRunStore();
    const run = makeRun({ workflowRunId: 'r1', steps: [makeStep()] });
    store.createRun(run);
    run.steps.push(makeStep({ stepId: 'propose' }));
    run.status = 'failed';
    expect(store.getRun('r1')?.steps).toHaveLength(1);
    expect(store.getRun('r1')?.status).toBe('completed');
  });

  it('lists runs and filters by status and workflowId', () => {
    const store = new InMemoryWorkflowRunStore();
    store.createRun(makeRun({ workflowRunId: 'r1', status: 'interrupted', workflowId: 'rescue' }));
    store.createRun(makeRun({ workflowRunId: 'r2', status: 'completed', workflowId: 'rescue' }));
    store.createRun(makeRun({ workflowRunId: 'r3', status: 'interrupted', workflowId: 'handoff' }));
    expect(store.listRuns().length).toBe(3);
    expect(store.listRuns({ status: 'interrupted' }).map((r) => r.workflowRunId).sort()).toEqual([
      'r1',
      'r3',
    ]);
    expect(store.listRuns({ workflowId: 'handoff' }).map((r) => r.workflowRunId)).toEqual(['r3']);
  });

  it('deletes a run', () => {
    const store = new InMemoryWorkflowRunStore();
    store.createRun(makeRun({ workflowRunId: 'r1' }));
    store.deleteRun('r1');
    expect(store.getRun('r1')).toBeUndefined();
  });
});
