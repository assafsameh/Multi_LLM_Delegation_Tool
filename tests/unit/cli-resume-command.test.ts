/**
 * CLI resume commands through ClaudeCodeHost — integration test with real SQLite.
 * Mirrors the helpers in persistence-restart.integration.test.ts (temp dir, openPersistence,
 * ClaudeCodeHost, FakeProcessRunner, CapableProvider).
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

const dirs: string[] = [];
function tmpDir(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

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

/** Compute the fingerprint of the rescue workflow (to match what the engine will expect). */
const rescueFp = computeWorkflowFingerprint(rescueWorkflow);

/**
 * Seeds a rescue run that is interrupted at verify-execution:
 * diagnose + propose completed, apply skipped, verify-execution interrupted (host-restarted).
 * This is the simplest resumable state (verify-execution is restartable/idempotent).
 */
function seedResumableRun(dbPath: string, runId: string): void {
  const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
  p.runStore.createRun(
    makeRun({
      workflowRunId: runId,
      workflowId: 'rescue',
      providerId: 'capable',
      status: 'interrupted',
      interruptionReason: 'host-restarted',
      workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: rescueFp,
      input: { objective: 'add.js returns a-b instead of a+b' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed', summary: 'off-by-op bug' }),
        makeStep({ stepId: 'propose', status: 'completed', summary: 'flip - to +' }),
        makeStep({ stepId: 'apply', status: 'skipped', skipReason: 'write-not-authorized' }),
        makeStep({ stepId: 'verify-execution', status: 'interrupted', interruptionReason: 'host-restarted' }),
      ],
    }),
  );
  p.close();
}

/**
 * Seeds a rescue run that is interrupted at apply with write-outcome-unknown.
 * diagnose + propose completed, apply interrupted (write-outcome-unknown).
 */
function seedWriteUnknownRun(dbPath: string, runId: string): void {
  const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
  p.runStore.createRun(
    makeRun({
      workflowRunId: runId,
      workflowId: 'rescue',
      providerId: 'capable',
      status: 'interrupted',
      interruptionReason: 'host-restarted',
      workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: rescueFp,
      input: { objective: 'some problem' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed', summary: 'found bug' }),
        makeStep({ stepId: 'propose', status: 'completed', summary: 'fix proposal' }),
        makeStep({
          stepId: 'apply',
          status: 'interrupted',
          write: true,
          interruptionReason: 'write-outcome-unknown',
        }),
      ],
    }),
  );
  p.close();
}

describe('workflow resume-plan command', () => {
  it('returns assessment + plan for a resumable interrupted run', async () => {
    const dbPath = path.join(tmpDir('orch-resumeplan-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws-');
    seedResumableRun(dbPath, 'resumable');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', ['resume-plan', 'resumable'])) as {
      ok: boolean;
      assessment: { status: string; resumeFromStepId?: string };
      plan?: {
        resumeFromStepId: string;
        preservedStepIds: string[];
        restartedStepIds: string[];
        remainingStepIds: string[];
      };
    };

    expect(result.ok).toBe(true);
    expect(result.assessment.status).toBe('resumable');
    expect(result.assessment.resumeFromStepId).toBe('verify-execution');
    expect(result.plan).toBeDefined();
    expect(result.plan!.resumeFromStepId).toBe('verify-execution');
    expect(result.plan!.preservedStepIds).toEqual(['diagnose', 'propose', 'apply']);
    expect(result.plan!.restartedStepIds).toEqual(['verify-execution']);
    expect(result.plan!.remainingStepIds).toEqual(['verify-review']);

    host.close();
  });

  it('returns assessment without plan for a non-resumable run (write-outcome-unknown)', async () => {
    const dbPath = path.join(tmpDir('orch-resumeplan2-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws2-');
    seedWriteUnknownRun(dbPath, 'writeunk');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', ['resume-plan', 'writeunk'])) as {
      ok: boolean;
      assessment: { status: string; reasonCode: string };
      plan?: unknown;
    };

    expect(result.ok).toBe(true);
    expect(result.assessment.status).toBe('requires-review');
    expect(result.assessment.reasonCode).toBe('WRITE_OUTCOME_UNKNOWN');
    expect(result.plan).toBeUndefined();

    host.close();
  });

  it('returns error for unknown run id', async () => {
    const dbPath = path.join(tmpDir('orch-resumeplan3-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws3-');
    const host = makeHost(dbPath, workspaceRoot);

    const result = (await host.dispatch('workflow', ['resume-plan', 'nonexistent'])) as {
      ok: boolean;
      error: { code: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('INVALID_TASK');

    host.close();
  });
});

describe('workflow resume command', () => {
  it('completes a resumable interrupted run from verify-execution and increments resumeAttempt', async () => {
    const dbPath = path.join(tmpDir('orch-resume-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws4-');
    seedResumableRun(dbPath, 'resumable-exec');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', ['resume', 'resumable-exec'])) as {
      ok: boolean;
      result: { workflowRunId: string; status: string };
    };

    expect(result.ok).toBe(true);
    expect(result.result.workflowRunId).toBe('resumable-exec');
    expect(result.result.status).toBe('completed');

    // Verify persisted run's resumeAttempt incremented.
    const inspected = (await host.dispatch('workflow', ['inspect', 'resumable-exec'])) as {
      ok: boolean;
      run: { status: string; resumeAttempt?: number };
    };
    expect(inspected.run.status).toBe('completed');
    expect(inspected.run.resumeAttempt).toBe(1);

    host.close();
  });

  it('returns WORKFLOW_NOT_INTERRUPTED when run is already completed (second resume)', async () => {
    const dbPath = path.join(tmpDir('orch-resume2-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws5-');
    seedResumableRun(dbPath, 'resume-twice');

    const host = makeHost(dbPath, workspaceRoot);

    // First resume: completes the run.
    const first = (await host.dispatch('workflow', ['resume', 'resume-twice'])) as {
      ok: boolean;
      result: { status: string };
    };
    expect(first.ok).toBe(true);
    expect(first.result.status).toBe('completed');

    // Second resume: should fail because run is no longer interrupted.
    const second = (await host.dispatch('workflow', ['resume', 'resume-twice'])) as {
      ok: boolean;
      error: { code: string };
    };
    expect(second.ok).toBe(false);
    expect(second.error.code).toBe('WORKFLOW_NOT_INTERRUPTED');

    host.close();
  });

  it('returns WORKFLOW_REQUIRES_REVIEW for write-outcome-unknown run', async () => {
    const dbPath = path.join(tmpDir('orch-resume3-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws6-');
    seedWriteUnknownRun(dbPath, 'writeunk-resume');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', ['resume', 'writeunk-resume'])) as {
      ok: boolean;
      error: { code: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('WORKFLOW_REQUIRES_REVIEW');

    host.close();
  });
});

describe('workflow resolve-interruption command', () => {
  it('flips apply to completed when --write-outcome applied with --evidence provided', async () => {
    const dbPath = path.join(tmpDir('orch-resolve-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws7-');
    seedWriteUnknownRun(dbPath, 'resolve-run');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', [
      'resolve-interruption',
      'resolve-run',
      '--write-outcome',
      'applied',
      '--evidence',
      'git diff shows +a+b',
    ])) as { ok: boolean; run?: { workflowRunId: string; resolution?: unknown } };

    expect(result.ok).toBe(true);

    // Verify the step was flipped to completed in the persisted store.
    const inspected = (await host.dispatch('workflow', ['inspect', 'resolve-run'])) as {
      ok: boolean;
      run: { steps: { stepId: string; status: string; interruptionReason?: string }[] };
    };
    const apply = inspected.run.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('completed');
    expect(apply.interruptionReason).toBeUndefined();

    host.close();
  });

  it('returns INVALID_TASK when --write-outcome applied has no --evidence', async () => {
    const dbPath = path.join(tmpDir('orch-resolve2-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws8-');
    seedWriteUnknownRun(dbPath, 'resolve-noe');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', [
      'resolve-interruption',
      'resolve-noe',
      '--write-outcome',
      'applied',
    ])) as { ok: boolean; error: { code: string } };

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('INVALID_TASK');

    host.close();
  });

  it('marks apply as skipped when --write-outcome not-applied with evidence', async () => {
    const dbPath = path.join(tmpDir('orch-resolve3-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws9-');
    seedWriteUnknownRun(dbPath, 'resolve-notapp');

    const host = makeHost(dbPath, workspaceRoot);
    const result = (await host.dispatch('workflow', [
      'resolve-interruption',
      'resolve-notapp',
      '--write-outcome',
      'not-applied',
      '--evidence',
      'no diff observed',
    ])) as { ok: boolean };

    expect(result.ok).toBe(true);

    const inspected = (await host.dispatch('workflow', ['inspect', 'resolve-notapp'])) as {
      ok: boolean;
      run: { steps: { stepId: string; status: string }[] };
    };
    const apply = inspected.run.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('skipped');

    host.close();
  });

  it('returns INVALID_TASK for unknown run', async () => {
    const dbPath = path.join(tmpDir('orch-resolve4-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws10-');
    const host = makeHost(dbPath, workspaceRoot);

    const result = (await host.dispatch('workflow', [
      'resolve-interruption',
      'nope',
      '--write-outcome',
      'applied',
      '--evidence',
      'x',
    ])) as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('INVALID_TASK');

    host.close();
  });
});
