import { describe, it, expect } from 'vitest';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { LeaseManager, LEASE_DURATION_MS } from '../../src/core/persistence/lease.js';
import { makeRun } from '../support/run-fixtures.js';

function store() {
  const s = new InMemoryWorkflowRunStore();
  s.createRun(makeRun({ workflowRunId: 'r', status: 'interrupted' }));
  return s;
}

describe('LeaseManager', () => {
  it('acquires a lease on an interrupted run', () => {
    const s = store();
    const mgr = new LeaseManager(s, { now: () => 1000 });
    const lease = mgr.acquire('r', 'ownerA');
    expect(lease).toBeDefined();
    expect(lease!.ownerId).toBe('ownerA');
    expect(s.getRun('r')!.lease?.ownerId).toBe('ownerA');
    expect(s.getRun('r')!.status).toBe('resuming');
  });

  it('rejects a second acquisition while a live lease is held', () => {
    const s = store();
    const mgr = new LeaseManager(s, { now: () => 1000 });
    expect(mgr.acquire('r', 'ownerA')).toBeDefined();
    expect(mgr.acquire('r', 'ownerB')).toBeUndefined();
  });

  it('reclaims an expired lease', () => {
    const s = store();
    let t = 1000;
    const mgr = new LeaseManager(s, { now: () => t });
    expect(mgr.acquire('r', 'ownerA')).toBeDefined();
    t += LEASE_DURATION_MS + 1;
    // simulate the still-interrupted run whose owner died (status put back by test):
    const run = s.getRun('r')!; run.status = 'interrupted'; s.updateRun(run);
    expect(mgr.acquire('r', 'ownerB')).toBeDefined();
    expect(s.getRun('r')!.lease?.ownerId).toBe('ownerB');
  });

  it('renews only for the owner and clears on release', () => {
    const s = store();
    let t = 1000;
    const mgr = new LeaseManager(s, { now: () => t });
    mgr.acquire('r', 'ownerA');
    t += 100;
    expect(mgr.renew('r', 'ownerA')).toBe(true);
    expect(mgr.renew('r', 'ownerB')).toBe(false);
    mgr.release('r', 'ownerA');
    expect(s.getRun('r')!.lease).toBeUndefined();
  });
});
