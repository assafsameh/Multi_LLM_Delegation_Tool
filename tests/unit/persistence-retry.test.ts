import { describe, it, expect } from 'vitest';
import { buildRetryRun, assertRetryEligible } from '../../src/core/persistence/retry.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

describe('buildRetryRun', () => {
  const original = makeRun({
    workflowRunId: 'orig',
    status: 'interrupted',
    attempt: 1,
    accessMode: 'workspace-write',
    input: { objective: 'fix add.js', accessMode: 'workspace-write' },
    output: { verification: 'not-verified' },
    verificationEvidence: { commands: [] },
    providerSessionMetadata: { providerSessionRef: 'thread-abc' },
    steps: [makeStep({ stepId: 'diagnose', status: 'completed' })],
    interruptionReason: 'host-restarted',
  });

  it('creates a new run linked to the original with incremented attempt', () => {
    const retry = buildRetryRun(original, { newRunId: 'retry-1', now: () => 1000 });
    expect(retry.workflowRunId).toBe('retry-1');
    expect(retry.retryOfWorkflowRunId).toBe('orig');
    expect(retry.attempt).toBe(2);
    expect(retry.status).toBe('created');
  });

  it('reuses the original validated workflow input', () => {
    const retry = buildRetryRun(original, { newRunId: 'retry-1', now: () => 1000 });
    expect(retry.input).toEqual({ objective: 'fix add.js', accessMode: 'workspace-write' });
    expect(retry.workflowId).toBe(original.workflowId);
    expect(retry.providerId).toBe(original.providerId);
  });

  it('starts fresh: no steps, output, evidence, session metadata, or interruption reason', () => {
    const retry = buildRetryRun(original, { newRunId: 'retry-1', now: () => 1000 });
    expect(retry.steps).toEqual([]);
    expect(retry.output).toBeUndefined();
    expect(retry.verificationEvidence).toBeUndefined();
    expect(retry.providerSessionMetadata).toBeUndefined();
    expect(retry.interruptionReason).toBeUndefined();
  });

  it('does NOT reuse stale write authorization — access defaults to read-only unless re-supplied', () => {
    const noAuth = buildRetryRun(original, { newRunId: 'r', now: () => 1 });
    expect(noAuth.accessMode).toBe('read-only');
    const reAuth = buildRetryRun(original, { newRunId: 'r', now: () => 1, accessMode: 'workspace-write' });
    expect(reAuth.accessMode).toBe('workspace-write');
  });

  it('leaves the original run unchanged', () => {
    buildRetryRun(original, { newRunId: 'retry-1', now: () => 1000 });
    expect(original.status).toBe('interrupted');
    expect(original.steps).toHaveLength(1);
  });
});

describe('assertRetryEligible', () => {
  it('allows retrying an interrupted or terminal run', () => {
    for (const status of ['interrupted', 'failed', 'timed_out', 'cancelled', 'stopped', 'completed'] as const) {
      expect(() => assertRetryEligible(makeRun({ status }))).not.toThrow();
    }
  });

  it('rejects retrying an in-flight run', () => {
    for (const status of ['created', 'running'] as const) {
      expect(() => assertRetryEligible(makeRun({ status }))).toThrow(OrchestratorError);
    }
  });
});
