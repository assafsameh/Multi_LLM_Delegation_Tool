import { describe, it, expect } from 'vitest';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function setup() {
  const registry = new ProviderRegistry();
  registry.register(new FakeProvider());
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(registry, {
    host: 'claude-code',
    primaryAgent: 'claude',
    taskManager,
  });
  const native = new NativeCapabilityEngine(registry, {
    host: 'claude-code',
    primaryAgent: 'claude',
    taskManager,
  });
  return { taskManager, common, native };
}

describe('engines through TaskManager', () => {
  it('runs a common capability foreground to a final normalized result', async () => {
    const { common } = setup();
    const res = await common.run({ type: 'review', providerId: 'fake', objective: 'x' });
    expect(res.status).toBe('completed');
    expect(res.findings).toHaveLength(1);
  });

  it('runs a native capability foreground and preserves the native result', async () => {
    const { native } = setup();
    const res = await native.run({
      providerId: 'fake',
      capabilityId: 'fake-native-capability',
      input: { ok: true },
    });
    expect(res.capabilityType).toBe('native');
    expect(res.nativeResult).toEqual({ capability: 'fake-native-capability', echo: { ok: true } });
  });

  it('returns a background task immediately with a taskId before completion', async () => {
    const { common, taskManager } = setup();
    const submitted = await common.run({
      type: 'review',
      providerId: 'fake',
      objective: 'x',
      executionMode: 'background',
    });
    expect(submitted.taskId).toBeTruthy();
    expect(['queued', 'running']).toContain(submitted.status);
    expect(submitted.findings).toBeUndefined(); // not fabricated

    const done = await taskManager.waitFor(submitted.taskId);
    expect(done.status).toBe('completed');
    expect(taskManager.result(submitted.taskId).state).toBe('completed');
    expect(taskManager.status(submitted.taskId).status).toBe('completed');
  });

  it('shares one TaskManager across common and native paths for status/result', async () => {
    const { common, native, taskManager } = setup();
    const c = await common.run({ type: 'review', providerId: 'fake', objective: 'x' });
    const n = await native.run({
      providerId: 'fake',
      capabilityId: 'fake-native-capability',
      input: { ok: true },
    });
    expect(taskManager.status(c.taskId).capabilityType).toBe('common');
    expect(taskManager.status(n.taskId).capabilityType).toBe('native');
  });
});
