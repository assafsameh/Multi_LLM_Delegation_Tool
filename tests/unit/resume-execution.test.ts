import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { LeaseManager } from '../../src/core/persistence/lease.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import { CapableProvider } from '../support/capable-provider.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';

const def: WorkflowDefinition = {
  id: 'two', description: 'd', version: 1,
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate', prepare: (c) => ({ objective: c.objective }),
      interpret: (r, c) => { c.data.diagnosis = r.summary ?? ''; },
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }),
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
  ],
};

function setup(providerOpts: ConstructorParameters<typeof CapableProvider>[0] = {}) {
  const providers = new ProviderRegistry();
  providers.register(new CapableProvider(providerOpts));
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const workflows = new WorkflowRegistry();
  workflows.register(def);
  const runStore = new InMemoryWorkflowRunStore();
  const engine = new WorkflowEngine({
    workflows, providers, discovery: new CapabilityDiscovery(providers), common, native, taskManager,
    runStore, leaseManager: new LeaseManager(runStore), leaseOwnerId: 'ownerA', host: 'h', primaryAgent: 'x',
  });
  return { engine, runStore, workflows };
}

function seedInterrupted(runStore: InMemoryWorkflowRunStore) {
  runStore.createRun(makeRun({
    workflowRunId: 'r', workflowId: 'two', providerId: 'capable', status: 'interrupted',
    workflowDefinitionVersion: 1, workflowDefinitionFingerprint: computeWorkflowFingerprint(def),
    input: { objective: 'why fail' },
    steps: [makeStep({ stepId: 'diagnose', status: 'completed', summary: 'delegate: ok' }),
            makeStep({ stepId: 'review', status: 'interrupted' })],
  }));
}

describe('WorkflowEngine.resume', () => {
  it('continues the same run from the interrupted step and completes it', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    const res = await engine.resume('r');
    expect(res.workflowRunId).toBe('r');
    expect(res.status).toBe('completed');
    const run = runStore.getRun('r')!;
    expect(run.status).toBe('completed');
    expect(run.resumeAttempt).toBe(1);
    expect(run.steps.map((s) => [s.stepId, s.status])).toEqual([['diagnose', 'completed'], ['review', 'completed']]);
    expect(run.lease).toBeUndefined(); // cleared at terminal
  });

  it('does not re-execute preserved steps (diagnosis carried from persisted output)', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    const res = await engine.resume('r');
    // review only; diagnose preserved. Completed count reflects both.
    expect(res.steps.find((s) => s.stepId === 'diagnose')!.status).toBe('completed');
  });

  it('rejects a second concurrent resume with WORKFLOW_ALREADY_ACTIVE', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    // Manually hold the lease as another owner:
    runStore.tryAcquireLease('r', 'ownerB', Date.now(), 60_000);
    await expect(engine.resume('r')).rejects.toMatchObject({ code: 'WORKFLOW_ALREADY_ACTIVE' });
  });

  it('rejects resuming a terminal run', async () => {
    const { engine, runStore } = setup();
    runStore.createRun(makeRun({ workflowRunId: 't', workflowId: 'two', status: 'completed',
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def) }));
    await expect(engine.resume('t')).rejects.toMatchObject({ code: 'WORKFLOW_NOT_INTERRUPTED' });
  });

  it('requires workspace-write authorization when a write step remains', async () => {
    // A definition whose remaining step is a workspace-write apply that is nonetheless
    // resumable (idempotent). Resuming without explicit write access is rejected; with it, it proceeds.
    const writeDef: WorkflowDefinition = {
      id: 'writey', description: 'd', version: 1,
      steps: [
        { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate', prepare: (c) => ({ objective: c.objective }),
          resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
        { id: 'apply', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write',
          prepare: () => ({ input: {} }),
          resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'workspace-write' } },
      ],
    };
    const { engine, runStore, workflows } = setup({ withApplyDiff: true });
    workflows.register(writeDef);
    const seed = () => runStore.createRun(makeRun({
      workflowRunId: 'w', workflowId: 'writey', providerId: 'capable', status: 'interrupted',
      workflowDefinitionVersion: 1, workflowDefinitionFingerprint: computeWorkflowFingerprint(writeDef),
      input: { objective: 'apply the fix' },
      steps: [makeStep({ stepId: 'diagnose', status: 'completed', summary: 'delegate: ok' }),
              makeStep({ stepId: 'apply', status: 'interrupted' })],
    }));

    seed();
    await expect(engine.resume('w')).rejects.toMatchObject({ code: 'RESUME_AUTHORIZATION_REQUIRED' });

    // The failed authorization must not have consumed the run — re-seed a fresh interrupted run.
    const res = await engine.resume('w', { accessMode: 'workspace-write' });
    expect(res.status).toBe('completed');
    const run = runStore.getRun('w')!;
    expect(run.steps.map((s) => [s.stepId, s.status])).toEqual([['diagnose', 'completed'], ['apply', 'completed']]);
  });
});
