import { describe, it, expect } from 'vitest';
import {
  runStatusCommand,
  runResultCommand,
  runCancelCommand,
} from '../../src/cli/task-commands.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

function setup() {
  const registry = new ProviderRegistry();
  registry.register(new FakeProvider());
  const taskManager = new TaskManager();
  const engine = new CommonCapabilityEngine(registry, {
    host: 'h',
    primaryAgent: 'claude',
    taskManager,
  });
  return { taskManager, engine };
}

describe('CLI task commands', () => {
  it('status returns structured metadata for a known task', async () => {
    const { engine, taskManager } = setup();
    const res = await engine.run({ type: 'review', providerId: 'fake', objective: 'x' });
    const out = runStatusCommand([res.taskId], taskManager);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.status.taskId).toBe(res.taskId);
      expect(out.status.provider).toBe('fake');
      expect(out.status.capabilityType).toBe('common');
      expect(out.status.status).toBe('completed');
    }
  });

  it('result returns the stored result for a completed task', async () => {
    const { engine, taskManager } = setup();
    const res = await engine.run({ type: 'review', providerId: 'fake', objective: 'x' });
    const out = runResultCommand([res.taskId], taskManager);
    expect(out.ok).toBe(true);
    if (out.ok && 'result' in out) expect(out.result.taskId).toBe(res.taskId);
  });

  it('status/result/cancel return TASK_NOT_FOUND for an unknown task', async () => {
    const { taskManager } = setup();
    const s = runStatusCommand(['ghost'], taskManager);
    const r = runResultCommand(['ghost'], taskManager);
    const c = await runCancelCommand(['ghost'], taskManager);
    expect(s.ok).toBe(false);
    expect(r.ok).toBe(false);
    expect(c.ok).toBe(false);
    if (!s.ok) expect(s.error.code).toBe('TASK_NOT_FOUND');
    if (!c.ok) expect(c.error.code).toBe('TASK_NOT_FOUND');
  });

  it('requires a taskId argument', () => {
    const { taskManager } = setup();
    const out = runStatusCommand([], taskManager);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });
});
