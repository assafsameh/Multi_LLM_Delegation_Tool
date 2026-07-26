/**
 * Real-SQLite crash/resume integration tests — scenarios A–E.
 * Mirrors helpers in persistence-restart.integration.test.ts:
 *   - temp dir via mkdtempSync / rmSync in afterEach
 *   - openPersistence({ type: 'sqlite', ... }) for seeding
 *   - ClaudeCodeHost with CapableProvider + FakeProcessRunner
 *   - makeRun / makeStep from tests/support/run-fixtures.js
 *
 * The rescue workflow is used for all scenarios because ClaudeCodeHost registers it
 * as a built-in, so recovery and the engine can resolve the definition and compute
 * the correct fingerprint.
 *
 * CapableProvider does NOT advertise apply-diff. Therefore the `apply` step is always
 * skipped transparently (it is optional). Steps that need workspace-write authorization
 * (because apply is ahead in the definition) require --access workspace-write on resume.
 * FakeProcessRunner returns exit-code 0 for all commands → verify-execution passes.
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
// Helpers shared by all scenarios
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

/** Fingerprint of the built-in rescue workflow. Seeded runs must use this exact value. */
const rescueFp = computeWorkflowFingerprint(rescueWorkflow);

/**
 * Build a ClaudeCodeHost backed by a real SQLite file.
 * FakeProcessRunner returns exit-code 0 for every command → verify-execution passes.
 * CapableProvider exposes delegate + review (no apply-diff) → apply step is skipped.
 */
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
    // FakeProcessRunner returns { exitCode: 0 } by default → verify-execution passes.
    processRunner: new FakeProcessRunner({}),
  });
}

// ---------------------------------------------------------------------------
// Scenario A — verify-execution crash → resumable
//
// Seeded as `running` with currentStepId: verify-execution so startup recovery
// reclassifies it to `interrupted + resumeAssessment.status: resumable`.
//
// Steps: diagnose completed, propose completed, apply skipped, verify-execution running.
//
// verify-execution has `resumability: restartable`, no write ahead after it,
// so requiresWriteAuthorization is false → no --access needed.
//
// Expected after restart:
//   - status: interrupted, resumeAssessment.status: resumable, resumeFromStepId: verify-execution
//
// Expected after `workflow resume`:
//   - same workflowRunId, status: completed, resumeAttempt: 1
//   - apply NOT re-run (stays skipped)
// ---------------------------------------------------------------------------

describe('Scenario A — verify-execution crash → resumable', () => {
  it('host restart marks interrupted+resumable; resume completes from verify-execution', async () => {
    const dbPath = path.join(tmpDir('orch-scenA-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-wsA-');

    // Seed: running, crashed at verify-execution
    {
      const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
      p.runStore.createRun(
        makeRun({
          workflowRunId: 'run-a',
          workflowId: 'rescue',
          providerId: 'capable',
          status: 'running',
          currentStepId: 'verify-execution',
          workflowDefinitionVersion: 1,
          workflowDefinitionFingerprint: rescueFp,
          input: {
            objective: 'fix it',
            // verification commands are re-used from the persisted input during resume
            verification: { commands: ['echo ok'] },
          },
          // seed output so ctx.data is populated during resume (seeded by RunPersister.forResume)
          output: { diagnosis: 'found bug', proposal: 'fix proposal' },
          steps: [
            makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found bug' }),
            makeStep({ stepId: 'propose', status: 'completed', summary: 'fix proposal' }),
            makeStep({ stepId: 'apply', status: 'skipped', skipReason: 'write-not-authorized' }),
            makeStep({ stepId: 'verify-execution', status: 'running' }),
          ],
        }),
      );
      p.close();
    }

    // Restart the host — startup recovery reclassifies running → interrupted + assesses
    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).toContain('run-a');

    // inspect shows interrupted + resumeAssessment
    const inspected = (await host.dispatch('workflow', ['inspect', 'run-a'])) as {
      ok: boolean;
      run: {
        status: string;
        resumeAssessment?: { status: string; resumeFromStepId?: string };
        steps: { stepId: string; status: string }[];
      };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.status).toBe('interrupted');
    expect(inspected.run.resumeAssessment?.status).toBe('resumable');
    expect(inspected.run.resumeAssessment?.resumeFromStepId).toBe('verify-execution');

    // apply step must still be skipped before resume
    const applyBeforeResume = inspected.run.steps.find((s) => s.stepId === 'apply');
    expect(applyBeforeResume?.status).toBe('skipped');

    // Resume — no --access needed (no write ahead of verify-execution)
    const resumeResult = (await host.dispatch('workflow', ['resume', 'run-a'])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
      error?: { code: string };
    };
    expect(resumeResult.ok).toBe(true);
    expect(resumeResult.result?.workflowRunId).toBe('run-a');
    expect(resumeResult.result?.status).toBe('completed');

    // Persisted state after resume
    const afterResume = (await host.dispatch('workflow', ['inspect', 'run-a'])) as {
      ok: boolean;
      run: {
        status: string;
        resumeAttempt?: number;
        steps: { stepId: string; status: string }[];
      };
    };
    expect(afterResume.run.status).toBe('completed');
    expect(afterResume.run.resumeAttempt).toBe(1);

    // apply must NOT have been re-run — still skipped
    const applyAfterResume = afterResume.run.steps.find((s) => s.stepId === 'apply');
    expect(applyAfterResume?.status).toBe('skipped');

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Scenario B — propose crash
//
// Seeded: diagnose completed, propose running → recovery marks propose interrupted.
// Assessment: resumable from propose, requiresWriteAuthorization: true (apply is ahead).
// Resume: must pass --access workspace-write (apply would run but gets skipped since no
//         apply-diff capability is available). Diagnose preserved, propose re-runs, all
//         later steps run. Run completes.
// ---------------------------------------------------------------------------

describe('Scenario B — propose crash → resume restarts propose, preserves diagnose', () => {
  it('host restart marks interrupted; resume re-runs propose and completes', async () => {
    const dbPath = path.join(tmpDir('orch-scenB-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-wsB-');

    {
      const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
      p.runStore.createRun(
        makeRun({
          workflowRunId: 'run-b',
          workflowId: 'rescue',
          providerId: 'capable',
          status: 'running',
          currentStepId: 'propose',
          workflowDefinitionVersion: 1,
          workflowDefinitionFingerprint: rescueFp,
          input: {
            objective: 'fix the bug',
            verification: { commands: ['echo ok'] },
          },
          // seed output so ctx.data gets diagnosis during resume
          output: { diagnosis: 'root cause identified' },
          steps: [
            makeStep({ stepId: 'diagnose', status: 'completed', summary: 'root cause identified' }),
            makeStep({ stepId: 'propose', status: 'running' }),
          ],
        }),
      );
      p.close();
    }

    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).toContain('run-b');

    const inspected = (await host.dispatch('workflow', ['inspect', 'run-b'])) as {
      ok: boolean;
      run: {
        status: string;
        resumeAssessment?: { status: string; resumeFromStepId?: string };
        steps: { stepId: string; status: string }[];
      };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.status).toBe('interrupted');
    expect(inspected.run.resumeAssessment?.status).toBe('resumable');
    expect(inspected.run.resumeAssessment?.resumeFromStepId).toBe('propose');
    // requiresWriteAuthorization is redacted in inspect output (field name contains "authorization")
    // The fact that --access workspace-write is required is verified implicitly below:

    // diagnose preserved (completed before crash)
    expect(inspected.run.steps.find((s) => s.stepId === 'diagnose')?.status).toBe('completed');

    // Must pass --access workspace-write because apply is ahead in the definition
    // (apply will be skipped since CapableProvider has no apply-diff, but auth is still required)
    const resumeResult = (await host.dispatch('workflow', ['resume', 'run-b', '--access', 'workspace-write'])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
      error?: { code: string };
    };
    expect(resumeResult.ok).toBe(true);
    expect(resumeResult.result?.workflowRunId).toBe('run-b');
    expect(resumeResult.result?.status).toBe('completed');

    const afterResume = (await host.dispatch('workflow', ['inspect', 'run-b'])) as {
      run: {
        status: string;
        resumeAttempt?: number;
        steps: { stepId: string; status: string }[];
      };
    };
    expect(afterResume.run.status).toBe('completed');
    expect(afterResume.run.resumeAttempt).toBe(1);
    // diagnose still completed (preserved, not re-run)
    expect(afterResume.run.steps.find((s) => s.stepId === 'diagnose')?.status).toBe('completed');

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Scenario C — apply crash (write: true) → write-outcome-unknown
//
// Seeded: diagnose+propose completed, apply running with write:true.
// After restart: apply is interrupted/write-outcome-unknown.
// `workflow resume` → { ok: false, error: { code: 'WORKFLOW_REQUIRES_REVIEW' } }
// `workflow retry` → ok (new run, separate path, linked via retryOf); confirm via inspect.
// ---------------------------------------------------------------------------

describe('Scenario C — apply crash → WORKFLOW_REQUIRES_REVIEW; retry still available', () => {
  it('recovery marks apply write-outcome-unknown; resume is blocked; retry succeeds', async () => {
    const dbPath = path.join(tmpDir('orch-scenC-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-wsC-');

    {
      const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
      p.runStore.createRun(
        makeRun({
          workflowRunId: 'run-c',
          workflowId: 'rescue',
          providerId: 'capable',
          status: 'running',
          currentStepId: 'apply',
          workflowDefinitionVersion: 1,
          workflowDefinitionFingerprint: rescueFp,
          input: {
            objective: 'fix the crash',
            verification: { commands: ['echo ok'] },
          },
          output: { diagnosis: 'found it', proposal: 'patch X' },
          steps: [
            makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found it' }),
            makeStep({ stepId: 'propose', status: 'completed', summary: 'patch X' }),
            makeStep({ stepId: 'apply', status: 'running', write: true }),
          ],
        }),
      );
      p.close();
    }

    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).toContain('run-c');

    // Recovery must mark apply as write-outcome-unknown
    const inspected = (await host.dispatch('workflow', ['inspect', 'run-c'])) as {
      ok: boolean;
      run: {
        status: string;
        resumeAssessment?: { status: string; reasonCode?: string };
        steps: { stepId: string; status: string; interruptionReason?: string }[];
      };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.status).toBe('interrupted');
    const applyStep = inspected.run.steps.find((s) => s.stepId === 'apply');
    expect(applyStep?.status).toBe('interrupted');
    expect(applyStep?.interruptionReason).toBe('write-outcome-unknown');
    // Assessment should be requires-review
    expect(inspected.run.resumeAssessment?.status).toBe('requires-review');

    // Resume is blocked
    const resumeResult = (await host.dispatch('workflow', ['resume', 'run-c'])) as {
      ok: boolean;
      error?: { code: string };
    };
    expect(resumeResult.ok).toBe(false);
    expect(resumeResult.error?.code).toBe('WORKFLOW_REQUIRES_REVIEW');

    // Retry is still available (new run, different path)
    const retryResult = (await host.dispatch('workflow', ['retry', 'run-c'])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
    };
    expect(retryResult.ok).toBe(true);
    expect(retryResult.result?.status).toBe('completed');
    const newRunId = retryResult.result?.workflowRunId;
    expect(newRunId).not.toBe('run-c');

    // Confirm retry lineage via inspect of the new run
    const newRunInspected = (await host.dispatch('workflow', ['inspect', newRunId!])) as {
      ok: boolean;
      run: { status: string; retryOf?: string; attempt?: number };
    };
    expect(newRunInspected.ok).toBe(true);
    expect(newRunInspected.run.retryOf).toBe('run-c');
    expect(newRunInspected.run.attempt).toBe(2);

    // Original run still interrupted (unchanged)
    const originalAfterRetry = (await host.dispatch('workflow', ['inspect', 'run-c'])) as {
      run: { status: string };
    };
    expect(originalAfterRetry.run.status).toBe('interrupted');

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Scenario D — apply completed, verify-execution crash
//
// Seeded: diagnose+propose+apply all completed (apply write:true), verify-execution running.
// After restart: verify-execution interrupted/host-restarted. apply stays completed.
// Assessment: resumable from verify-execution, requiresWriteAuthorization: false (no write ahead).
// Resume → from verify-execution; apply NOT re-run; run completes.
// ---------------------------------------------------------------------------

describe('Scenario D — apply completed, verify-execution crash → resume from verify-execution', () => {
  it('recovery preserves completed apply; resume completes from verify-execution', async () => {
    const dbPath = path.join(tmpDir('orch-scenD-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-wsD-');

    {
      const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
      p.runStore.createRun(
        makeRun({
          workflowRunId: 'run-d',
          workflowId: 'rescue',
          providerId: 'capable',
          status: 'running',
          currentStepId: 'verify-execution',
          workflowDefinitionVersion: 1,
          workflowDefinitionFingerprint: rescueFp,
          input: {
            objective: 'fix the crash',
            verification: { commands: ['echo ok'] },
          },
          output: { diagnosis: 'found it', proposal: 'patch X', applied: 'applied diff' },
          steps: [
            makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found it' }),
            makeStep({ stepId: 'propose', status: 'completed', summary: 'patch X' }),
            makeStep({ stepId: 'apply', status: 'completed', write: true, summary: 'applied diff' }),
            makeStep({ stepId: 'verify-execution', status: 'running' }),
          ],
        }),
      );
      p.close();
    }

    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).toContain('run-d');

    const inspected = (await host.dispatch('workflow', ['inspect', 'run-d'])) as {
      ok: boolean;
      run: {
        status: string;
        resumeAssessment?: { status: string; resumeFromStepId?: string };
        steps: { stepId: string; status: string }[];
      };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.status).toBe('interrupted');
    expect(inspected.run.resumeAssessment?.status).toBe('resumable');
    expect(inspected.run.resumeAssessment?.resumeFromStepId).toBe('verify-execution');
    // requiresWriteAuthorization is redacted in inspect output (field name contains "authorization")
    // No --access needed for this resume (verified implicitly: resume passes without it below):

    // apply remains completed (not write-outcome-unknown — it finished before crash)
    expect(inspected.run.steps.find((s) => s.stepId === 'apply')?.status).toBe('completed');

    // No --access needed (no write step ahead)
    const resumeResult = (await host.dispatch('workflow', ['resume', 'run-d'])) as {
      ok: boolean;
      result?: { workflowRunId: string; status: string };
      error?: { code: string };
    };
    expect(resumeResult.ok).toBe(true);
    expect(resumeResult.result?.workflowRunId).toBe('run-d');
    expect(resumeResult.result?.status).toBe('completed');

    const afterResume = (await host.dispatch('workflow', ['inspect', 'run-d'])) as {
      run: {
        status: string;
        resumeAttempt?: number;
        steps: { stepId: string; status: string }[];
      };
    };
    expect(afterResume.run.status).toBe('completed');
    expect(afterResume.run.resumeAttempt).toBe(1);
    // apply NOT re-run — stays completed from before crash
    expect(afterResume.run.steps.find((s) => s.stepId === 'apply')?.status).toBe('completed');

    host.close();
  });
});

// ---------------------------------------------------------------------------
// Scenario E — double resume: WORKFLOW_ALREADY_ACTIVE
//
// Design:
//   1. Seed an interrupted resumable run (already interrupted, no recovery).
//   2. Create the host (recovery sees it as interrupted and leaves it alone).
//   3. Acquire the lease on the same DB via a second persistence connection as 'other-owner'.
//      tryAcquireLease transitions status to 'resuming'.
//   4. dispatch('workflow', ['resume', id]) → engine sees status 'resuming' → WORKFLOW_ALREADY_ACTIVE.
//
// The lease must be live (non-expired) at dispatch time — using a 60_000ms duration ensures this.
// ---------------------------------------------------------------------------

describe('Scenario E — double resume attempt: WORKFLOW_ALREADY_ACTIVE', () => {
  it('returns WORKFLOW_ALREADY_ACTIVE when lease is held by another owner', async () => {
    const dbPath = path.join(tmpDir('orch-scenE-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-wsE-');

    // Seed: already interrupted (no running recovery needed)
    {
      const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
      p.runStore.createRun(
        makeRun({
          workflowRunId: 'run-e',
          workflowId: 'rescue',
          providerId: 'capable',
          status: 'interrupted',
          interruptionReason: 'host-restarted',
          workflowDefinitionVersion: 1,
          workflowDefinitionFingerprint: rescueFp,
          input: {
            objective: 'fix it',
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

    // Create the host first — recovery sees the run as 'interrupted' and doesn't touch it.
    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).not.toContain('run-e'); // already interrupted

    // Open a second persistence connection to the same DB and acquire the lease as 'other-owner'.
    // tryAcquireLease atomically transitions status from 'interrupted' → 'resuming'.
    // The dispatch happens while this lease is live (60s duration, far from expiry).
    const leaseHolder = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    try {
      const leased = leaseHolder.runStore.tryAcquireLease('run-e', 'other-owner', Date.now(), 60_000);
      expect(leased).toBeDefined(); // confirm lease was successfully acquired

      // dispatch resume — engine reads status 'resuming' → WORKFLOW_ALREADY_ACTIVE
      const resumeResult = (await host.dispatch('workflow', ['resume', 'run-e'])) as {
        ok: boolean;
        error?: { code: string };
      };
      expect(resumeResult.ok).toBe(false);
      expect(resumeResult.error?.code).toBe('WORKFLOW_ALREADY_ACTIVE');
    } finally {
      leaseHolder.close();
      host.close();
    }
  });
});
