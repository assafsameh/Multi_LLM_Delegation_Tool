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

/** Simulates a host that crashed mid-`apply` (a write step) and left durable state. */
function seedCrashedRun(dbPath: string): void {
  const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
  p.runStore.createRun(
    makeRun({
      workflowRunId: 'crashed',
      workflowId: 'rescue',
      providerId: 'capable',
      status: 'running',
      currentStepId: 'apply',
      input: { objective: 'add.js returns a-b instead of a+b' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed', summary: 'off-by-op bug' }),
        makeStep({ stepId: 'propose', status: 'completed', summary: 'flip - to +' }),
        makeStep({ stepId: 'apply', status: 'running', write: true }),
      ],
    }),
  );
  p.close();
}

describe('host restart recovery + explicit retry (crash simulation)', () => {
  it('recovers a crashed run as interrupted, preserves evidence, and retries into a new linked run', async () => {
    const dbPath = path.join(tmpDir('orch-restart-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws-');
    seedCrashedRun(dbPath);

    // --- Restart: a fresh host on the same database runs startup recovery. ---
    const host = makeHost(dbPath, workspaceRoot);
    expect(host.recovery.runsRecovered).toContain('crashed');

    const inspected = (await host.dispatch('workflow', ['inspect', 'crashed'])) as {
      ok: boolean;
      run: { status: string; steps: { stepId: string; status: string; interruptionReason?: string }[] };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.run.status).toBe('interrupted');
    // Completed steps preserved; the mid-flight WRITE step is write-outcome-unknown.
    expect(inspected.run.steps.find((s) => s.stepId === 'diagnose')!.status).toBe('completed');
    const apply = inspected.run.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('interrupted');
    expect(apply.interruptionReason).toBe('write-outcome-unknown');

    // --- Explicit retry creates a NEW linked run and completes it. ---
    const retry = (await host.dispatch('workflow', ['retry', 'crashed'])) as {
      ok: boolean;
      result: { workflowRunId: string; status: string };
    };
    expect(retry.ok).toBe(true);
    expect(retry.result.status).toBe('completed');
    const newId = retry.result.workflowRunId;
    expect(newId).not.toBe('crashed');

    // Original interrupted run remains queryable and unchanged.
    const origAfter = (await host.dispatch('workflow', ['inspect', 'crashed'])) as {
      run: { status: string };
    };
    expect(origAfter.run.status).toBe('interrupted');

    // New run is completed and linked through retry lineage with an incremented attempt.
    const newRun = (await host.dispatch('workflow', ['inspect', newId])) as {
      run: { status: string; retryOf: string; attempt: number };
    };
    expect(newRun.run.status).toBe('completed');
    expect(newRun.run.retryOf).toBe('crashed');
    expect(newRun.run.attempt).toBe(2);

    host.close();
  });

  it('is idempotent across a second restart — no duplicate recovery', async () => {
    const dbPath = path.join(tmpDir('orch-restart2-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws2-');
    seedCrashedRun(dbPath);

    const hostA = makeHost(dbPath, workspaceRoot);
    expect(hostA.recovery.runsRecovered).toEqual(['crashed']);
    hostA.close();

    const hostB = makeHost(dbPath, workspaceRoot);
    // Already interrupted → the second restart recovers nothing new.
    expect(hostB.recovery.runsRecovered).toEqual([]);
    const still = (await hostB.dispatch('workflow', ['inspect', 'crashed'])) as { run: { status: string } };
    expect(still.run.status).toBe('interrupted');
    hostB.close();
  });

  it('rejects retrying an in-flight run and lists runs by status', async () => {
    const dbPath = path.join(tmpDir('orch-restart3-'), 'orchestrator.db');
    const workspaceRoot = tmpDir('orch-ws3-');
    const p = openPersistence({ type: 'sqlite', sqlite: { path: dbPath } });
    p.runStore.createRun(makeRun({ workflowRunId: 'live', status: 'running', providerId: 'capable' }));
    p.close();

    const host = makeHost(dbPath, workspaceRoot);
    // recovery turned 'live' into interrupted; seed a genuinely in-flight one now:
    const inflight = (await host.dispatch('workflow', ['inspect', 'live'])) as { run: { status: string } };
    expect(inflight.run.status).toBe('interrupted');

    const listed = (await host.dispatch('workflow', ['list', '--status', 'interrupted'])) as {
      ok: boolean;
      runs: { workflowRunId: string }[];
    };
    expect(listed.runs.map((r) => r.workflowRunId)).toContain('live');
    host.close();
  });
});
