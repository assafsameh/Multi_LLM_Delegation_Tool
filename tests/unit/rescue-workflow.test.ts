import { describe, it, expect } from 'vitest';
import { rescueWorkflow } from '../../src/core/workflows/definitions/rescue.js';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { CapableProvider } from '../support/capable-provider.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { VerificationEngine } from '../../src/core/verification/verification-engine.js';
import { FakeProcessRunner } from '../support/fake-process-runner.js';
import type { LlmProvider } from '../../src/core/providers/provider.js';

function setup(provider: LlmProvider, runner = new FakeProcessRunner()) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  workflows.register(rescueWorkflow);
  const verification = new VerificationEngine(runner, {
    taskManager,
    workspaceRoot: '/ws',
    host: 'h',
    primaryAgent: 'x',
  });
  const engine = new WorkflowEngine({
    workflows, providers, discovery, common, native, taskManager,
    verification, workspaceRoot: '/ws', host: 'h', primaryAgent: 'x',
  });
  return { engine };
}

const req = (accessMode?: 'read-only' | 'workspace-write') => ({
  workflowId: 'rescue',
  providerId: 'capable',
  objective: 'Tests fail intermittently',
  ...(accessMode ? { accessMode } : {}),
});

describe('Rescue workflow', () => {
  it('read-only rescue completes diagnose/propose/verify and skips apply', async () => {
    const { engine } = setup(new CapableProvider({ withApplyDiff: true }));
    const res = await engine.run(req());
    expect(res.status).toBe('completed');
    const byId = Object.fromEntries(res.steps.map((s) => [s.stepId, s.status]));
    expect(byId).toEqual({
      diagnose: 'completed',
      propose: 'completed',
      apply: 'skipped',
      'verify-execution': 'completed',
      'verify-review': 'completed',
    });
    expect(res.steps.find((s) => s.stepId === 'apply')!.skipReason).toBe('write-not-authorized');
  });

  it('executes the apply step when write is authorized and supported', async () => {
    const provider = new CapableProvider({ withApplyDiff: true });
    const res = await setup(provider).engine.run(req('workspace-write'));
    expect(res.steps.find((s) => s.stepId === 'apply')!.status).toBe('completed');
    expect(provider.applyCalls).toBe(1);
  });

  it('skips apply transparently when the provider has no write/apply capability', async () => {
    const provider = new CapableProvider({ withApplyDiff: false });
    const res = await setup(provider).engine.run(req('workspace-write'));
    const apply = res.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('skipped');
    expect(apply.skipReason).toBe('capability-unavailable');
    expect(res.status).toBe('completed'); // optional skip does not fail the workflow
  });

  it('does not auto-retry a non-idempotent apply (write) on transient failure', async () => {
    const provider = new CapableProvider({ withApplyDiff: true, applyBehavior: 'fail-transient' });
    const res = await setup(provider).engine.run(req('workspace-write'));
    expect(provider.applyCalls).toBe(1); // no retry
    expect(res.steps.find((s) => s.stepId === 'apply')!.status).toBe('failed');
    expect(res.steps.find((s) => s.stepId === 'verify-review')!.status).toBe('completed'); // optional failure → continue
  });

  it('preserves partial results when a mandatory step fails', async () => {
    const provider = new CapableProvider({ withApplyDiff: true, failCommon: ['review'] }); // verify-review fails
    const res = await setup(provider).engine.run(req('workspace-write'));
    expect(res.status).toBe('failed');
    const byId = Object.fromEntries(res.steps.map((s) => [s.stepId, s.status]));
    expect(byId.diagnose).toBe('completed');
    expect(byId.propose).toBe('completed');
    expect(byId['verify-review']).toBe('failed');
  });

  it('is provider-agnostic: fails transparently when the provider lacks a required capability', async () => {
    // FakeProvider supports only review/challenge → diagnose (delegate) is unsupported.
    const res = await setup(new FakeProvider()).engine.run({ ...req(), providerId: 'fake' });
    expect(res.status).toBe('failed');
    expect(res.steps[0]!.stepId).toBe('diagnose');
    expect(res.steps[0]!.error?.code).toBe('PROVIDER_CAPABILITY_UNSUPPORTED');
  });

  it('freezes the canonical rescue step order and mandatory/access shape', () => {
    expect(rescueWorkflow.steps.map((s) => s.id)).toEqual([
      'diagnose',
      'propose',
      'apply',
      'verify-execution',
      'verify-review',
    ]);
    const byId = Object.fromEntries(rescueWorkflow.steps.map((s) => [s.id, s]));
    expect(byId.diagnose!.optional).toBeFalsy();
    expect(byId.diagnose!.accessMode ?? 'read-only').toBe('read-only');
    expect(byId.propose!.optional).toBeFalsy();
    expect(byId.propose!.accessMode ?? 'read-only').toBe('read-only');
    expect(byId.apply!.optional).toBe(true);
    expect(byId.apply!.accessMode).toBe('workspace-write');
    expect(byId['verify-execution']!.kind).toBe('verification');
    expect(byId['verify-review']!.optional).toBeFalsy();
    expect(byId['verify-review']!.accessMode ?? 'read-only').toBe('read-only');
  });

  it('reports verification as not-verified when no deterministic command ran (proposal only)', async () => {
    const res = await setup(new CapableProvider({ withApplyDiff: true })).engine.run(req());
    expect(res.outputs?.verification).toBe('not-verified');
  });

  it('remains not-verified when a change is applied but no deterministic checks ran', async () => {
    const res = await setup(new CapableProvider({ withApplyDiff: true })).engine.run(req('workspace-write'));
    expect(res.outputs?.verification).toBe('not-verified'); // apply alone is NOT evidence
  });

  it('never claims verified from a provider review alone (no fabricated success)', async () => {
    const roRes = await setup(new CapableProvider({ withApplyDiff: true })).engine.run(req());
    const wRes = await setup(new CapableProvider({ withApplyDiff: true })).engine.run(req('workspace-write'));
    expect(roRes.outputs?.verification).not.toBe('verified');
    expect(wRes.outputs?.verification).not.toBe('verified');
  });

  it('cancels cleanly during the diagnose step', async () => {
    const provider = new CapableProvider({ gateCommon: 'delegate', supportsCancel: true });
    const { engine } = setup(provider);
    const controller = new AbortController();
    const run = engine.run(req(), controller.signal);
    await provider.started;
    controller.abort();
    const res = await run;
    expect(res.status).toBe('cancelled');
    expect(res.steps[0]!.stepId).toBe('diagnose');
    expect(res.steps[0]!.status).toBe('cancelled');
    expect(provider.commonCalls).toEqual(['delegate']); // propose/verify never ran
  });

  it('declares resume policies matching the safe-resume matrix', () => {
    const byId = Object.fromEntries(rescueWorkflow.steps.map((s) => [s.id, s.resume]));
    expect(rescueWorkflow.version).toBe(1);
    expect(byId['diagnose']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
    expect(byId['apply']).toEqual({ resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' });
    expect(byId['verify-execution']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
    expect(byId['verify-review']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
  });
});
