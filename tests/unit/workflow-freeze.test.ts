import { describe, it, expect } from 'vitest';
import {
  SKIP_REASONS,
  STEP_STATUSES,
  WORKFLOW_STATUSES,
  type WorkflowDefinition,
} from '../../src/core/workflows/workflow.js';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { CapableProvider } from '../support/capable-provider.js';
import { GatedProvider } from '../support/gated-provider.js';
import type { LlmProvider } from '../../src/core/providers/provider.js';

function setup(provider: LlmProvider, defs: WorkflowDefinition[]) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  defs.forEach((d) => workflows.register(d));
  const engine = new WorkflowEngine({ workflows, providers, discovery, common, native, taskManager, host: 'h', primaryAgent: 'x' });
  return { engine };
}

describe('Workflow V1 frozen vocabulary', () => {
  // v0.2.0: `interrupted` added as a recovery-only status (Durable Task Persistence V1).
  // It is set exclusively by durable startup recovery — the live engine never emits it.
  // v0.3.0: `resuming` added as a live transitional status (Safe Mid-Workflow Resume V1).
  it('freezes the workflow status set', () => {
    expect(WORKFLOW_STATUSES).toEqual([
      'completed',
      'failed',
      'stopped',
      'timed_out',
      'cancelled',
      'resuming',
      'interrupted',
    ]);
  });
  it('freezes the step status set', () => {
    expect(STEP_STATUSES).toEqual([
      'completed',
      'skipped',
      'failed',
      'cancelled',
      'timed_out',
      'interrupted',
    ]);
  });
  it('freezes the skip-reason set', () => {
    expect(SKIP_REASONS).toEqual([
      'capability-unavailable',
      'write-not-authorized',
      'provider-unavailable',
      'workflow-cancelled',
      'timeout-budget-exhausted',
    ]);
  });
});

describe('Workflow timeout semantics', () => {
  const oneStep: WorkflowDefinition = {
    id: 'one',
    description: 'single review',
    steps: [{ id: 'r', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) }],
  };

  it('marks a step timed_out (and the workflow) when its budget elapses mid-step', async () => {
    const { engine } = setup(new GatedProvider({ id: 'gated' }), [oneStep]);
    const res = await engine.run({ workflowId: 'one', providerId: 'gated', objective: 'x', timeoutMs: 30 });
    expect(res.status).toBe('timed_out');
    expect(res.steps[0]!.status).toBe('timed_out');
  });

  it('skips a step with timeout-budget-exhausted when the deadline is already past', async () => {
    const { engine } = setup(new CapableProvider({}), [oneStep]);
    const res = await engine.run({ workflowId: 'one', providerId: 'capable', objective: 'x', timeoutMs: 0 });
    expect(res.status).toBe('timed_out');
    expect(res.steps[0]!.status).toBe('skipped');
    expect(res.steps[0]!.skipReason).toBe('timeout-budget-exhausted');
  });
});

describe('resolveCapability discovery constraint', () => {
  it('cannot select a capability the provider does not advertise', async () => {
    const bogus: WorkflowDefinition = {
      id: 'bogus',
      description: 'resolver returns an unadvertised capability',
      steps: [
        {
          id: 'x',
          capabilityType: 'native',
          capabilityId: 'apply-diff',
          optional: true,
          resolveCapability: () => ({ capabilityType: 'native', capabilityId: 'not-advertised' }),
          prepare: () => ({ input: {} }),
        },
      ],
    };
    const { engine } = setup(new CapableProvider({ withApplyDiff: true }), [bogus]);
    const res = await engine.run({ workflowId: 'bogus', providerId: 'capable', objective: 'x' });
    // resolver picked an id not in discovery → treated as unavailable → skipped, never executed
    expect(res.steps[0]!.status).toBe('skipped');
    expect(res.steps[0]!.skipReason).toBe('capability-unavailable');
  });
});
