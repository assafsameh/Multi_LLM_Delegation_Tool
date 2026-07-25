import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { GatedProvider } from '../support/gated-provider.js';

const twoStep: WorkflowDefinition = {
  id: 'two-step',
  description: 'review then challenge',
  steps: [
    { id: 'a', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) },
    { id: 'b', capabilityType: 'common', capabilityId: 'challenge', prepare: (c) => ({ objective: c.objective }) },
  ],
};

function setup(provider: GatedProvider) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  workflows.register(twoStep);
  const engine = new WorkflowEngine({
    workflows,
    providers,
    discovery,
    common,
    native,
    taskManager,
    host: 'h',
    primaryAgent: 'x',
  });
  return { engine, taskManager };
}

describe('WorkflowEngine mid-step cancellation', () => {
  it('cancels the active step and stops when the provider supports cancellation', async () => {
    const provider = new GatedProvider({ id: 'gated', supportsCancel: true });
    const { engine } = setup(provider);
    const controller = new AbortController();

    const run = engine.run({ workflowId: 'two-step', providerId: 'gated', objective: 'x' }, controller.signal);
    await provider.started; // step 'a' is in-flight
    controller.abort();
    const res = await run;

    expect(res.status).toBe('cancelled');
    expect(res.steps[0]!.status).toBe('cancelled');
    expect(provider.execCount).toBe(1); // step 'b' never started
  });

  it('stops waiting and reports truthfully when cancellation is unsupported', async () => {
    const provider = new GatedProvider({ id: 'gated', supportsCancel: false });
    const { engine } = setup(provider);
    const controller = new AbortController();

    const run = engine.run({ workflowId: 'two-step', providerId: 'gated', objective: 'x' }, controller.signal);
    await provider.started;
    controller.abort();
    const res = await run;

    expect(res.status).toBe('cancelled');
    expect(res.steps[0]!.status).toBe('cancelled');
    expect(provider.execCount).toBe(1); // no subsequent step

    // late completion of the abandoned step must not overwrite the returned result
    provider.release();
    await new Promise((r) => setTimeout(r, 5));
    expect(res.status).toBe('cancelled');
  });

  it('does not overwrite the workflow result when a cancelled step completes late', async () => {
    const provider = new GatedProvider({ id: 'gated', supportsCancel: true });
    const { engine } = setup(provider);
    const controller = new AbortController();
    const run = engine.run({ workflowId: 'two-step', providerId: 'gated', objective: 'x' }, controller.signal);
    await provider.started;
    controller.abort();
    const res = await run;
    provider.release();
    await new Promise((r) => setTimeout(r, 5));
    expect(res.status).toBe('cancelled');
    expect(res.steps).toHaveLength(1);
  });
});
