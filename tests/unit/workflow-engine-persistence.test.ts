import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { CapableProvider } from '../support/capable-provider.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';

const twoStep: WorkflowDefinition = {
  id: 'two',
  description: 'diagnose then review',
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate', prepare: (c) => ({ objective: c.objective }),
      interpret: (r, c) => { c.data.diagnosis = r.summary ?? ''; } },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) },
  ],
};

function setup(provider = new CapableProvider({}), defs: WorkflowDefinition[] = [twoStep]) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  defs.forEach((d) => workflows.register(d));
  const runStore = new InMemoryWorkflowRunStore();
  const engine = new WorkflowEngine({
    workflows, providers, discovery, common, native, taskManager, runStore, host: 'h', primaryAgent: 'x',
  });
  return { engine, runStore };
}

describe('WorkflowEngine run persistence', () => {
  it('persists a completed run with steps, output, and opaque provider session metadata', async () => {
    const { engine, runStore } = setup();
    const res = await engine.run({ workflowId: 'two', providerId: 'capable', objective: 'why fail' });
    expect(res.workflowRunId).toBeDefined();

    const run = runStore.getRun(res.workflowRunId)!;
    expect(run.status).toBe('completed');
    expect(run.workflowId).toBe('two');
    expect(run.providerId).toBe('capable');
    expect(run.attempt).toBe(1);
    expect(run.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['diagnose', 'completed'],
      ['review', 'completed'],
    ]);
    expect(run.output).toMatchObject({ diagnosis: 'delegate: ok' });
    // providerStatus captured verbatim as opaque data.
    expect(run.providerSessionMetadata).toEqual({ ok: true });
    expect(run.completedAt).toBeDefined();
  });

  it('persists a failed run while preserving completed step outputs', async () => {
    const provider = new CapableProvider({ failCommon: ['review'] });
    const { engine, runStore } = setup(provider);
    const res = await engine.run({ workflowId: 'two', providerId: 'capable', objective: 'x' });
    const run = runStore.getRun(res.workflowRunId)!;
    expect(run.status).toBe('failed');
    expect(run.steps[0]).toMatchObject({ stepId: 'diagnose', status: 'completed' });
    expect(run.steps[1]).toMatchObject({ stepId: 'review', status: 'failed' });
    expect(run.steps[1]!.error?.code).toBe('PROVIDER_EXECUTION_FAILED');
  });

  it('records retry lineage when supplied', async () => {
    const { engine, runStore } = setup();
    const res = await engine.run({
      workflowId: 'two', providerId: 'capable', objective: 'x',
      workflowRunId: 'retry-1', attempt: 2, retryOfWorkflowRunId: 'orig',
    });
    expect(res.workflowRunId).toBe('retry-1');
    const run = runStore.getRun('retry-1')!;
    expect(run.attempt).toBe(2);
    expect(run.retryOfWorkflowRunId).toBe('orig');
  });

  it('persists completed steps incrementally — a crash mid-step preserves earlier steps', async () => {
    // Regression for a bug found by the real SIGKILL verification: settled steps must be
    // flushed as they complete, not only at finalize, or a crash marks completed steps as
    // running (→ interrupted). Gate the 2nd step and inspect the durable store mid-flight.
    const provider = new CapableProvider({ gateCommon: 'review' });
    const { engine, runStore } = setup(provider);
    const runPromise = engine.run({ workflowId: 'two', providerId: 'capable', objective: 'x' });
    await provider.started; // 'review' is now blocked mid-execution

    const runs = runStore.listRuns({ status: 'running' });
    expect(runs).toHaveLength(1);
    const mid = runs[0]!;
    const byId = Object.fromEntries(mid.steps.map((s) => [s.stepId, s.status]));
    expect(byId.diagnose).toBe('completed'); // already settled and durable
    expect(byId.review).toBe('running'); // the in-flight step
    expect(mid.currentStepId).toBe('review');

    provider.release();
    await runPromise;
    expect(runStore.getRun(mid.workflowRunId)!.status).toBe('completed');
  });

  it('persists the workflow definition version and fingerprint at run start', async () => {
    const { engine, runStore } = setup();
    const res = await engine.run({ workflowId: 'two', providerId: 'capable', objective: 'x' });
    const run = runStore.getRun(res.workflowRunId)!;
    expect(run.workflowDefinitionVersion).toBe(1);
    expect(typeof run.workflowDefinitionFingerprint).toBe('string');
    expect(run.workflowDefinitionFingerprint!.length).toBeGreaterThan(0);
  });

  it('works unchanged when no runStore is configured', async () => {
    const providers = new ProviderRegistry();
    providers.register(new CapableProvider({}));
    const taskManager = new TaskManager();
    const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
    const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
    const workflows = new WorkflowRegistry();
    workflows.register(twoStep);
    const engine = new WorkflowEngine({
      workflows, providers, discovery: new CapabilityDiscovery(providers), common, native, taskManager,
      host: 'h', primaryAgent: 'x',
    });
    const res = await engine.run({ workflowId: 'two', providerId: 'capable', objective: 'x' });
    expect(res.status).toBe('completed');
    expect(res.workflowRunId).toBeDefined();
  });
});
