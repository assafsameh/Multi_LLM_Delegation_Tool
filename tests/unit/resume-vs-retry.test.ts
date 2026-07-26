/**
 * Resume vs. retry lineage semantics — verifies that the two continuation paths
 * produce categorically distinct run identities and bookkeeping:
 *
 *   Retry:  NEW workflowRunId, retryOf set, attempt incremented, resumeAttempt unchanged.
 *   Resume: SAME workflowRunId, resumeAttempt incremented, attempt unchanged, retryOf absent.
 *
 * Uses real SQLite (temp dir, cleaned up in afterEach) to exercise the full persistence
 * path and ensure the distinction survives a round-trip through the durable store.
 * CapableProvider + FakeProcessRunner keep the test deterministic and credential-free.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ClaudeCodeHost } from '../../src/hosts/claude-code/claude-code-host.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { loadConfig } from '../../src/core/config/config-loader.js';
import { openPersistence } from '../../src/persistence/open-persistence.js';
import { CapableProvider } from '../support/capable-provider.js';
import { FakeProcessRunner } from '../support/fake-process-runner.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';
import { rescueWorkflow } from '../../src/core/workflows/definitions/rescue.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const dirs: string[] = [];

function tmpDir(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const rescueFp = computeWorkflowFingerprint(rescueWorkflow);

function makeHost(dbPath: string, workspaceRoot: string): ClaudeCodeHost {
  const registry = new ProviderRegistry();
  registry.register(new CapableProvider({}));
  const config = loadConfig({
    providers: { capable: { enabled: true } },
    taskStore: { type: 'sqlite', sqlite: { path: dbPath } },
  });
  return new ClaudeCodeHost({
    registry,
    config,
    workspaceRoot,
    processRunner: new FakeProcessRunner({}),
  });
}

/**
 * Seeds an interrupted run at verify-execution (the simplest resumable state):
 *   diagnose + propose completed, apply skipped, verify-execution interrupted.
 * No write steps ahead → no --access needed for resume.
 */
function seedInterruptedRun(dbPath: string, runId: string): void {
  const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
  p.runStore.createRun(
    makeRun({
      workflowRunId: runId,
      workflowId: 'rescue',
      providerId: 'capable',
      status: 'interrupted',
      interruptionReason: 'host-restarted',
      attempt: 1,
      workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: rescueFp,
      input: {
        objective: 'add.js returns a-b instead of a+b',
        verification: { commands: ['echo ok'] },
      },
      output: { diagnosis: 'found bug', proposal: 'fix proposal' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found bug' }),
        makeStep({ stepId: 'propose', status: 'completed', summary: 'fix proposal' }),
        makeStep({ stepId: 'apply', status: 'skipped', skipReason: 'write-not-authorized' }),
        makeStep({ stepId: 'verify-execution', status: 'interrupted', interruptionReason: 'host-restarted' }),
      ],
    }),
  );
  p.close();
}

// ---------------------------------------------------------------------------
// Test: retry produces a NEW workflowRunId with retryOf + attempt incremented
// ---------------------------------------------------------------------------

describe('retry lineage', () => {
  it('creates a NEW workflowRunId, sets retryOf, increments attempt, leaves resumeAttempt unset', async () => {
    const dbPath = path.join(tmpDir('orch-rvr-retry-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws-retry-');
    const originalId = 'original-retry';

    seedInterruptedRun(dbPath, originalId);

    const host = makeHost(dbPath, workspaceRoot);

    const retryResult = (await host.dispatch('workflow', ['retry', originalId])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
    };

    expect(retryResult.ok).toBe(true);
    expect(retryResult.result?.status).toBe('completed');

    const newRunId = retryResult.result?.workflowRunId;

    // Retry produces a DIFFERENT run id
    expect(newRunId).toBeDefined();
    expect(newRunId).not.toBe(originalId);

    // Inspect the new retry run: retryOf points back to original, attempt incremented
    const newRunInspected = (await host.dispatch('workflow', ['inspect', newRunId!])) as {
      ok: boolean;
      run: {
        workflowRunId: string;
        status: string;
        retryOf?: string;
        attempt?: number;
        resumeAttempt?: number;
      };
    };
    expect(newRunInspected.ok).toBe(true);
    expect(newRunInspected.run.workflowRunId).toBe(newRunId);
    expect(newRunInspected.run.status).toBe('completed');
    // retryOf links the new run back to the original
    expect(newRunInspected.run.retryOf).toBe(originalId);
    // attempt incremented (original was attempt 1 → retry is attempt 2)
    expect(newRunInspected.run.attempt).toBe(2);
    // resumeAttempt is NOT set on a retry run (it was never resumed)
    expect(newRunInspected.run.resumeAttempt).toBeUndefined();

    // Original run is unchanged (still interrupted)
    const originalInspected = (await host.dispatch('workflow', ['inspect', originalId])) as {
      run: { status: string; resumeAttempt?: number };
    };
    expect(originalInspected.run.status).toBe('interrupted');
    expect(originalInspected.run.resumeAttempt).toBeUndefined();

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Test: resume keeps the SAME workflowRunId, increments resumeAttempt, leaves attempt unchanged
// ---------------------------------------------------------------------------

describe('resume lineage', () => {
  it('keeps the SAME workflowRunId, increments resumeAttempt, leaves attempt unchanged, retryOf absent', async () => {
    const dbPath = path.join(tmpDir('orch-rvr-resume-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws-resume-');
    const originalId = 'original-resume';

    seedInterruptedRun(dbPath, originalId);

    const host = makeHost(dbPath, workspaceRoot);

    const resumeResult = (await host.dispatch('workflow', ['resume', originalId])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
    };

    expect(resumeResult.ok).toBe(true);
    expect(resumeResult.result?.status).toBe('completed');

    // Resume keeps the SAME run id
    expect(resumeResult.result?.workflowRunId).toBe(originalId);

    // Inspect the run after resume: same id, resumeAttempt incremented, attempt unchanged
    const inspected = (await host.dispatch('workflow', ['inspect', originalId])) as {
      ok: boolean;
      run: {
        workflowRunId: string;
        status: string;
        retryOf?: string;
        attempt?: number;
        resumeAttempt?: number;
      };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.workflowRunId).toBe(originalId);
    expect(inspected.run.status).toBe('completed');
    // resumeAttempt incremented to 1 (was 0)
    expect(inspected.run.resumeAttempt).toBe(1);
    // attempt is UNCHANGED (still 1 — resume doesn't create a new attempt)
    expect(inspected.run.attempt).toBe(1);
    // retryOf is NOT set — this is not a retry
    expect(inspected.run.retryOf).toBeUndefined();

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Test: explicit side-by-side comparison of the two paths on the same base run
// ---------------------------------------------------------------------------

describe('retry vs resume — explicit lineage comparison', () => {
  it('retry: new id + retryOf + attempt+1; resume: same id + resumeAttempt+1 + attempt unchanged', async () => {
    // Two separate DBs for two independent experiments from the same base state.
    const dbRetry = path.join(tmpDir('orch-cmp-retry-'), 'orchestrator.db');
    const dbResume = path.join(tmpDir('orch-cmp-resume-'), 'orchestrator.db');
    const wsRetry = tmpDir('orch-ws-cmp-retry-');
    const wsResume = tmpDir('orch-ws-cmp-resume-');

    const runId = 'base-run';
    seedInterruptedRun(dbRetry, runId);
    seedInterruptedRun(dbResume, runId);

    // --- Retry path ---
    const retryHost = makeHost(dbRetry, wsRetry);
    const retryResult = (await retryHost.dispatch('workflow', ['retry', runId])) as {
      ok: boolean; result?: { workflowRunId: string; status: string };
    };
    expect(retryResult.ok).toBe(true);
    const retryRunId = retryResult.result?.workflowRunId;
    expect(retryRunId).not.toBe(runId); // NEW id

    const retryRunView = (await retryHost.dispatch('workflow', ['inspect', retryRunId!])) as {
      run: { attempt?: number; retryOf?: string; resumeAttempt?: number };
    };
    expect(retryRunView.run.attempt).toBe(2);        // attempt incremented
    expect(retryRunView.run.retryOf).toBe(runId);    // retryOf set
    expect(retryRunView.run.resumeAttempt).toBeUndefined(); // NOT a resume
    retryHost.close();

    // --- Resume path ---
    const resumeHost = makeHost(dbResume, wsResume);
    const resumeResult = (await resumeHost.dispatch('workflow', ['resume', runId])) as {
      ok: boolean; result?: { workflowRunId: string; status: string };
    };
    expect(resumeResult.ok).toBe(true);
    expect(resumeResult.result?.workflowRunId).toBe(runId); // SAME id

    const resumeRunView = (await resumeHost.dispatch('workflow', ['inspect', runId])) as {
      run: { attempt?: number; retryOf?: string; resumeAttempt?: number };
    };
    expect(resumeRunView.run.resumeAttempt).toBe(1); // resumeAttempt incremented
    expect(resumeRunView.run.attempt).toBe(1);        // attempt UNCHANGED
    expect(resumeRunView.run.retryOf).toBeUndefined(); // NOT a retry
    resumeHost.close();
  });
});
