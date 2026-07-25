import { describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import { ClaudeCodeHost } from '../../src/hosts/claude-code/claude-code-host.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { CapableProvider } from '../support/capable-provider.js';
import { FakeProcessRunner } from '../support/fake-process-runner.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

function host(): ClaudeCodeHost {
  const registry = new ProviderRegistry();
  registry.register(new FakeProvider());
  registry.register(new CapableProvider({ withApplyDiff: true }));
  // Command-less workspace + fake runner so verification never spawns a real process in unit tests.
  return new ClaudeCodeHost({
    registry,
    host: 'claude-code',
    primaryAgent: 'claude',
    workspaceRoot: tmpdir(),
    processRunner: new FakeProcessRunner(),
  });
}

describe('ClaudeCodeHost (long-lived session)', () => {
  it('routes a foreground common command to a normalized result', async () => {
    const out = await host().dispatch('review', ['--provider', 'fake', '--objective', 'x']);
    expect(out.ok).toBe(true);
  });

  it('routes capabilities discovery', async () => {
    const out = (await host().dispatch('capabilities', [])) as {
      ok: boolean;
      providers: { id: string }[];
    };
    expect(out.ok).toBe(true);
    expect(out.providers.map((p) => p.id)).toContain('fake');
  });

  it('routes a native invocation', async () => {
    const out = await host().dispatch('native', [
      '--provider',
      'fake',
      '--capability',
      'fake-native-capability',
      '--input',
      '{"ok":true}',
    ]);
    expect(out.ok).toBe(true);
  });

  it('keeps ONE task manager alive: background submit, then status/result see the same task', async () => {
    const h = host();
    const submitted = (await h.dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      'x',
      '--background',
    ])) as { ok: true; result: { taskId: string; status: string } };
    expect(submitted.ok).toBe(true);
    const taskId = submitted.result.taskId;
    expect(['queued', 'running']).toContain(submitted.result.status);

    await flush();
    const status = (await h.dispatch('status', [taskId])) as { ok: boolean; status: { status: string } };
    expect(status.ok).toBe(true);
    expect(status.status.status).toBe('completed');

    const result = (await h.dispatch('result', [taskId])) as { ok: boolean };
    expect(result.ok).toBe(true);
  });

  it('provides a help command listing the supported operations', async () => {
    const out = (await host().dispatch('help', [])) as { ok: boolean; commands: string[] };
    expect(out.ok).toBe(true);
    expect(out.commands).toEqual(
      expect.arrayContaining(['review', 'challenge', 'delegate', 'consult', 'capabilities', 'native', 'status', 'result', 'cancel']),
    );
  });

  it('returns a typed error for an unknown command', async () => {
    const out = (await host().dispatch('frobnicate', [])) as { ok: boolean; error?: { code: string } };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('INVALID_TASK');
  });

  it('routes /ai:workflow rescue through the workflow engine', async () => {
    const out = (await host().dispatch('workflow', [
      'rescue',
      '--provider',
      'capable',
      '--objective',
      'flaky tests',
    ])) as { ok: boolean; result?: { workflowId: string; status: string } };
    expect(out.ok).toBe(true);
    expect(out.result?.workflowId).toBe('rescue');
  });

  it('routes /ai:workflow handoff through the handoff engine', async () => {
    const out = (await host().dispatch('workflow', [
      'handoff',
      '--provider',
      'capable',
      '--objective',
      'continue refactor',
    ])) as { ok: boolean; result?: { workflowId: string; achievedMode: string } };
    expect(out.ok).toBe(true);
    expect(out.result?.workflowId).toBe('handoff');
    expect(['context-only', 'new-provider-session', 'native-session-transfer']).toContain(
      out.result?.achievedMode,
    );
  });

  it('returns WORKFLOW_NOT_FOUND for an unknown workflow', async () => {
    const out = (await host().dispatch('workflow', [
      'ghost',
      '--provider',
      'capable',
      '--prompt',
      'x',
    ])) as { ok: boolean; error?: { code: string } };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('WORKFLOW_NOT_FOUND');
  });

  it('cancel targets the shared store (unknown → TASK_NOT_FOUND)', async () => {
    const out = (await host().dispatch('cancel', ['ghost'])) as {
      ok: boolean;
      error?: { code: string };
    };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('TASK_NOT_FOUND');
  });
});
