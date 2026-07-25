import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

const demo: WorkflowDefinition = {
  id: 'demo',
  description: 'challenge then review',
  steps: [
    { id: 'challenge', capabilityType: 'common', capabilityId: 'challenge', prepare: (c) => ({ objective: c.objective }) },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) },
  ],
};

const needsConsult: WorkflowDefinition = {
  id: 'needs-consult',
  description: 'requires an unsupported capability',
  steps: [{ id: 'consult', capabilityType: 'common', capabilityId: 'consult', prepare: (c) => ({ objective: c.objective }) }],
};

const optionalConsult: WorkflowDefinition = {
  id: 'optional-consult',
  description: 'optional unsupported step then review',
  steps: [
    { id: 'consult', capabilityType: 'common', capabilityId: 'consult', optional: true, prepare: (c) => ({ objective: c.objective }) },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) },
  ],
};

const writeFlow: WorkflowDefinition = {
  id: 'write',
  description: 'optional native write step',
  steps: [
    {
      id: 'apply',
      capabilityType: 'native',
      capabilityId: 'fake-native-write',
      accessMode: 'workspace-write',
      optional: true,
      prepare: () => ({ input: {} }),
    },
  ],
};

function setup() {
  const providers = new ProviderRegistry();
  providers.register(new FakeProvider());
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'claude', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'claude', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  [demo, needsConsult, optionalConsult, writeFlow].forEach((w) => workflows.register(w));
  const engine = new WorkflowEngine({ workflows, providers, discovery, common, native, taskManager, host: 'h', primaryAgent: 'claude' });
  return { engine };
}

describe('WorkflowEngine (foundation)', () => {
  it('runs sequential common steps and returns a structured advisory result', async () => {
    const res = await setup().engine.run({ workflowId: 'demo', providerId: 'fake', objective: 'x' });
    expect(res.status).toBe('completed');
    expect(res.metadata.advisory).toBe(true);
    expect(res.steps.map((s) => s.stepId)).toEqual(['challenge', 'review']);
    expect(res.steps.every((s) => s.status === 'completed')).toBe(true);
  });

  it('fails transparently when a mandatory step capability is unavailable (no emulation)', async () => {
    const res = await setup().engine.run({ workflowId: 'needs-consult', providerId: 'fake', objective: 'x' });
    expect(res.status).toBe('failed');
    expect(res.steps[0]!.status).toBe('failed');
    expect(res.steps[0]!.error?.code).toBe('PROVIDER_CAPABILITY_UNSUPPORTED');
  });

  it('skips an optional unavailable step and continues', async () => {
    const res = await setup().engine.run({ workflowId: 'optional-consult', providerId: 'fake', objective: 'x' });
    expect(res.status).toBe('completed');
    expect(res.steps[0]!.status).toBe('skipped');
    expect(res.steps[1]!.status).toBe('completed');
  });

  it('skips a write step when the workflow is not authorized for write', async () => {
    const res = await setup().engine.run({ workflowId: 'write', providerId: 'fake', objective: 'x' });
    expect(res.steps[0]!.status).toBe('skipped');
    expect(res.steps[0]!.skipReason).toBe('write-not-authorized');
  });

  it('runs a write step when explicitly authorized', async () => {
    const res = await setup().engine.run({
      workflowId: 'write',
      providerId: 'fake',
      objective: 'x',
      accessMode: 'workspace-write',
    });
    expect(res.steps[0]!.status).toBe('completed');
  });

  it('throws WORKFLOW_NOT_FOUND for an unknown workflow', async () => {
    await expect(setup().engine.run({ workflowId: 'ghost', providerId: 'fake', objective: 'x' })).rejects.toMatchObject({
      code: 'WORKFLOW_NOT_FOUND',
    });
  });

  it('stops (cancelled) when the abort signal is already set', async () => {
    const controller = new AbortController();
    controller.abort();
    const res = await setup().engine.run({ workflowId: 'demo', providerId: 'fake', objective: 'x' }, controller.signal);
    expect(res.status).toBe('cancelled');
    expect(res.steps).toEqual([]);
  });
});
