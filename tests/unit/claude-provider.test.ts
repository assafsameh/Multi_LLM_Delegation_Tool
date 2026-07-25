import { describe, it, expect } from 'vitest';
import { ClaudeProvider } from '../../src/providers/claude/claude-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import type { CommonCapabilityRequest } from '../../src/core/providers/provider.js';

function commonReq(type: CommonCapabilityRequest['type'], objective = 'do it'): CommonCapabilityRequest {
  return {
    taskId: 't',
    type,
    providerId: 'claude',
    objective,
    context: { objective },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
  };
}

describe('ClaudeProvider', () => {
  it('has id "claude" and declares the common capabilities', () => {
    const p = new ClaudeProvider(new FakeCliRunner());
    expect(p.id).toBe('claude');
    expect(p.getCapabilities().common).toEqual(['review', 'challenge', 'delegate', 'consult']);
  });

  it('exposes no unverified native capabilities (honest asymmetry vs Codex)', () => {
    const p = new ClaudeProvider(new FakeCliRunner());
    expect(p.getCapabilities().native).toEqual([]);
  });

  it('reports unavailable when the claude binary is absent', async () => {
    const p = new ClaudeProvider(new FakeCliRunner({ present: false }));
    expect((await p.healthCheck()).available).toBe(false);
    expect((await p.getRuntimeAvailability()).commonUnavailable).toContain('review');
  });

  it('runs a common capability via `claude -p` in a separate process', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: 'Looks solid.', stderr: '', exitCode: 0 }),
    });
    const p = new ClaudeProvider(runner);
    const res = await p.executeCommon(commonReq('review'));
    expect(res.summary).toBe('Looks solid.');
    expect(runner.calls[0]!.args).toContain('-p');
  });

  it('throws PROVIDER_EXECUTION_FAILED on non-zero exit', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: '', stderr: 'nope', exitCode: 2 }),
    });
    const p = new ClaudeProvider(runner);
    await expect(p.executeCommon(commonReq('consult'))).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_FAILED',
    });
  });
});
