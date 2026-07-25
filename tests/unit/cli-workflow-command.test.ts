import { describe, it, expect } from 'vitest';
import { runWorkflowCommand } from '../../src/cli/workflow-command.js';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { HandoffEngine } from '../../src/core/workflows/handoff-engine.js';
import { registerBuiltinWorkflows } from '../../src/core/workflows/definitions/index.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { CapableProvider } from '../support/capable-provider.js';

function deps() {
  const providers = new ProviderRegistry();
  providers.register(new CapableProvider({ withApplyDiff: true }));
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  registerBuiltinWorkflows(workflows);
  const workflowEngine = new WorkflowEngine({ workflows, providers, discovery, common, native, taskManager, host: 'h', primaryAgent: 'x' });
  const handoffEngine = new HandoffEngine({ providers, discovery, common, native, host: 'h', primaryAgent: 'x' });
  return { workflowEngine, handoffEngine };
}

describe('runWorkflowCommand (surface + validation)', () => {
  it('runs rescue with --prompt/--access/--timeout-ms', async () => {
    const out = await runWorkflowCommand(
      ['rescue', '--provider', 'capable', '--prompt', 'flaky tests', '--access', 'read-only', '--timeout-ms', '600000'],
      deps(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect((out.result as { workflowId: string }).workflowId).toBe('rescue');
  });

  it('runs handoff with --mode/--objective', async () => {
    const out = await runWorkflowCommand(
      ['handoff', '--provider', 'capable', '--objective', 'continue', '--mode', 'new-provider-session'],
      deps(),
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect((out.result as { achievedMode: string }).achievedMode).toBe('new-provider-session');
  });

  it('unknown workflow → WORKFLOW_NOT_FOUND', async () => {
    const out = await runWorkflowCommand(['ghost', '--provider', 'capable', '--prompt', 'x'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('WORKFLOW_NOT_FOUND');
  });

  it('unknown provider → PROVIDER_NOT_FOUND', async () => {
    const out = await runWorkflowCommand(['rescue', '--provider', 'ghost', '--prompt', 'x'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('PROVIDER_NOT_FOUND');
  });

  it('invalid --access → INVALID_TASK', async () => {
    const out = await runWorkflowCommand(['rescue', '--provider', 'capable', '--prompt', 'x', '--access', 'root'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('invalid --mode → INVALID_TASK', async () => {
    const out = await runWorkflowCommand(['handoff', '--provider', 'capable', '--objective', 'x', '--mode', 'teleport'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('invalid --timeout-ms → INVALID_TASK', async () => {
    const out = await runWorkflowCommand(['rescue', '--provider', 'capable', '--prompt', 'x', '--timeout-ms', 'soon'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('missing --prompt/--objective → INVALID_TASK', async () => {
    const out = await runWorkflowCommand(['rescue', '--provider', 'capable'], deps());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('INVALID_TASK');
  });

  it('requesting native-session-transfer without support → typed native error (no false claim)', async () => {
    const out = await runWorkflowCommand(
      ['handoff', '--provider', 'capable', '--objective', 'x', '--mode', 'native-session-transfer'],
      deps(),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED');
  });
});
