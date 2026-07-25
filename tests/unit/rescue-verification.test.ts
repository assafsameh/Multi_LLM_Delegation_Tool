import { describe, it, expect } from 'vitest';
import { rescueWorkflow } from '../../src/core/workflows/definitions/rescue.js';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { VerificationEngine } from '../../src/core/verification/verification-engine.js';
import { CapableProvider } from '../support/capable-provider.js';
import { FakeProcessRunner, failResult, passResult } from '../support/fake-process-runner.js';

function setup(runner: FakeProcessRunner) {
  const providers = new ProviderRegistry();
  providers.register(new CapableProvider({ withApplyDiff: true }));
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  workflows.register(rescueWorkflow);
  const verification = new VerificationEngine(runner, { taskManager, workspaceRoot: '/ws', host: 'h', primaryAgent: 'x' });
  const engine = new WorkflowEngine({ workflows, providers, discovery, common, native, taskManager, verification, workspaceRoot: '/ws', host: 'h', primaryAgent: 'x' });
  return { engine };
}

const req = (verification: object, accessMode: 'read-only' | 'workspace-write' = 'read-only') => ({
  workflowId: 'rescue',
  providerId: 'capable',
  objective: 'Fix the failing parser test',
  accessMode,
  verification,
});

describe('Rescue deterministic verification', () => {
  it('is verified when the deterministic check passes (evidence, not opinion)', async () => {
    const runner = new FakeProcessRunner({ 'npm test': passResult() });
    const res = await setup(runner).engine.run(req({ commands: ['npm test'] }));
    expect(res.status).toBe('completed');
    expect(res.outputs?.verification).toBe('verified');
    const ev = res.outputs?.verificationEvidence as { commands: { exitCode?: number }[] };
    expect(ev.commands[0]!.exitCode).toBe(0); // real command + exit code in evidence
    expect(runner.calls).toEqual([['npm', 'test']]);
  });

  it('is not-verified when the deterministic check fails', async () => {
    const res = await setup(new FakeProcessRunner({ 'npm test': failResult() })).engine.run(
      req({ commands: ['npm test'] }),
    );
    expect(res.outputs?.verification).toBe('not-verified');
  });

  it('verify-review cannot upgrade a not-verified deterministic verdict', async () => {
    const res = await setup(new FakeProcessRunner({ 'npm test': failResult() })).engine.run(
      req({ commands: ['npm test'] }),
    );
    // advisory review ran but the deterministic verdict stands
    expect(res.steps.find((s) => s.stepId === 'verify-review')!.status).toBe('completed');
    expect(res.outputs?.verification).toBe('not-verified');
  });

  it('fails the workflow when required verification is unavailable', async () => {
    const res = await setup(new FakeProcessRunner()).engine.run(req({ required: true }));
    expect(res.status).toBe('failed');
    expect(res.outputs?.verification).toBe('not-verified');
    expect(res.steps.find((s) => s.stepId === 'verify-execution')!.status).toBe('failed');
  });

  it('workspace-write rescue: apply completes and passing checks yield verified with evidence', async () => {
    const runner = new FakeProcessRunner({ 'npm test': passResult() });
    const res = await setup(runner).engine.run(req({ commands: ['npm test'] }, 'workspace-write'));
    expect(res.steps.find((s) => s.stepId === 'apply')!.status).toBe('completed'); // change applied
    expect(res.outputs?.verification).toBe('verified');
    const ev = res.outputs?.verificationEvidence as { overallOutcome: string; commands: unknown[] };
    expect(ev.overallOutcome).toBe('passed');
    expect(ev.commands).toHaveLength(1);
  });

  it('does not require workspace-write merely to run tests (read-only rescue can be verified)', async () => {
    const res = await setup(new FakeProcessRunner({ 'npm test': passResult() })).engine.run(
      req({ commands: ['npm test'] }, 'read-only'),
    );
    expect(res.steps.find((s) => s.stepId === 'apply')!.status).toBe('skipped');
    expect(res.outputs?.verification).toBe('verified');
  });
});
