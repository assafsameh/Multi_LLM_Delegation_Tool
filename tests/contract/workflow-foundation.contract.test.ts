import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { runWorkflowContract } from './workflow-contract.js';

const demo: WorkflowDefinition = {
  id: 'demo',
  description: 'challenge then review',
  steps: [
    { id: 'challenge', capabilityType: 'common', capabilityId: 'challenge', prepare: (c) => ({ objective: c.objective }) },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }) },
  ],
};

runWorkflowContract('FakeProvider foundation', () => {
  const providers = new ProviderRegistry();
  providers.register(new FakeProvider());
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'claude', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'claude', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  workflows.register(demo);
  const engine = new WorkflowEngine({ workflows, providers, discovery, common, native, taskManager, host: 'h', primaryAgent: 'claude' });
  return { workflows, engine, runnableWorkflowId: 'demo', providerId: 'fake' };
});
