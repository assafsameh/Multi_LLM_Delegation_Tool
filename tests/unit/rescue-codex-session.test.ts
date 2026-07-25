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
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import { FakeProcessRunner, passResult } from '../support/fake-process-runner.js';

const jsonl = (threadId: string, text: string) =>
  [
    JSON.stringify({ type: 'thread.started', thread_id: threadId }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
  ].join('\n');

function setup() {
  const cliRunner = new FakeCliRunner({
    present: true,
    responder: (args: string[]) => {
      const ri = args.indexOf('resume');
      if (ri >= 0) return { stdout: jsonl(args[ri + 1]!, 'resumed reply'), stderr: '', exitCode: 0 };
      return { stdout: jsonl('thread-XYZ', 'created reply'), stderr: '', exitCode: 0 };
    },
  });
  const providers = new ProviderRegistry();
  providers.register(new CodexProvider(cliRunner));
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const discovery = new CapabilityDiscovery(providers);
  const workflows = new WorkflowRegistry();
  workflows.register(rescueWorkflow);
  // workspaceRoot = project root (has .git) so apply's requiresGitRepository is satisfied.
  const workspaceRoot = process.cwd();
  const verification = new VerificationEngine(new FakeProcessRunner({ 'node test.js': passResult() }), {
    taskManager, workspaceRoot, host: 'h', primaryAgent: 'x',
  });
  const engine = new WorkflowEngine({
    workflows, providers, discovery, common, native, taskManager, verification, workspaceRoot,
    host: 'h', primaryAgent: 'x',
  });
  return { engine, cliRunner };
}

describe('Codex session-coupled rescue', () => {
  it('runs diagnose→propose→apply→verify-review in ONE Codex thread and reaches verified', async () => {
    const { engine, cliRunner } = setup();
    const res = await engine.run({
      workflowId: 'rescue',
      providerId: 'codex',
      objective: 'add.js returns a-b instead of a+b',
      accessMode: 'workspace-write',
      verification: { commands: ['node test.js'], required: true },
    });

    const byId = Object.fromEntries(res.steps.map((s) => [s.stepId, s.status]));
    expect(byId).toEqual({
      diagnose: 'completed',
      propose: 'completed',
      apply: 'completed',
      'verify-execution': 'completed',
      'verify-review': 'completed',
    });
    expect(res.status).toBe('completed');
    expect(res.outputs?.verification).toBe('verified'); // deterministic node test.js passed

    // apply resolved the session-coupled capability (not the stale apply-diff path)
    expect(res.steps.find((s) => s.stepId === 'apply')!.capabilityId).toBe('session-apply');

    // Exactly ONE Codex session created, then reused: diagnose creates thread-XYZ,
    // propose + apply + verify-review all resume thread-XYZ.
    const creates = cliRunner.calls.filter((c) => !c.args.includes('resume'));
    const resumes = cliRunner.calls.filter((c) => c.args.includes('resume'));
    expect(creates).toHaveLength(1);
    expect(resumes.length).toBeGreaterThanOrEqual(3);
    expect(resumes.every((c) => c.args.includes('thread-XYZ'))).toBe(true);
    // the apply resume used a workspace-write sandbox
    expect(resumes.some((c) => c.args.includes('workspace-write'))).toBe(true);
  });

  it('regression: apply is session-coupled, never a separate stateless `codex apply`', async () => {
    const { engine, cliRunner } = setup();
    await engine.run({
      workflowId: 'rescue',
      providerId: 'codex',
      objective: 'fix it',
      accessMode: 'workspace-write',
      verification: { commands: ['node test.js'] },
    });
    // The old failure was a separate `codex apply` with no diff. Ensure it never happens.
    expect(cliRunner.calls.some((c) => c.args[0] === 'apply' && c.args.length === 1)).toBe(false);
  });
});
