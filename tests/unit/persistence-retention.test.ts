import { describe, it, expect } from 'vitest';
import { selectForRetention } from '../../src/core/persistence/retention.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { runRetention } from '../../src/core/persistence/retention.js';
import { makeRun } from '../support/run-fixtures.js';

const DAY = 86_400_000;
const NOW = 100 * DAY;

function terminal(id: string, ageDays: number) {
  return makeRun({
    workflowRunId: id,
    status: 'completed',
    completedAt: new Date(NOW - ageDays * DAY).toISOString(),
    createdAt: new Date(NOW - ageDays * DAY).toISOString(),
  });
}

describe('selectForRetention', () => {
  it('deletes terminal records older than maxCompletedAgeDays', () => {
    const runs = [terminal('old', 40), terminal('recent', 5)];
    expect(selectForRetention(runs, { maxCompletedAgeDays: 30 }, NOW)).toEqual(['old']);
  });

  it('never deletes running, created, or interrupted records regardless of age', () => {
    const runs = [
      makeRun({ workflowRunId: 'run', status: 'running', updatedAt: new Date(0).toISOString() }),
      makeRun({ workflowRunId: 'intr', status: 'interrupted', updatedAt: new Date(0).toISOString() }),
    ];
    expect(selectForRetention(runs, { maxCompletedAgeDays: 1, maxRecords: 0 }, NOW)).toEqual([]);
  });

  it('enforces maxRecords by deleting the oldest terminal records first', () => {
    const runs = [terminal('a', 3), terminal('b', 2), terminal('c', 1)];
    expect(selectForRetention(runs, { maxRecords: 2 }, NOW)).toEqual(['a']);
  });

  it('never deletes a run referenced by an active (interrupted) retry lineage', () => {
    const original = terminal('orig', 90); // very old, would normally be purged
    const retry = makeRun({
      workflowRunId: 'retry',
      status: 'interrupted',
      retryOfWorkflowRunId: 'orig',
    });
    expect(selectForRetention([original, retry], { maxCompletedAgeDays: 30 }, NOW)).toEqual([]);
  });
});

describe('runRetention', () => {
  it('deletes selected records from the store and returns their ids', () => {
    const store = new InMemoryWorkflowRunStore();
    store.createRun(terminal('old', 40));
    store.createRun(terminal('recent', 1));
    const deleted = runRetention(store, { maxCompletedAgeDays: 30 }, NOW);
    expect(deleted).toEqual(['old']);
    expect(store.getRun('old')).toBeUndefined();
    expect(store.getRun('recent')).toBeDefined();
  });
});
