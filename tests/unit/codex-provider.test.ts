import { describe, it, expect } from 'vitest';
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import type { CommonCapabilityRequest, NativeCapabilityRequest } from '../../src/core/providers/provider.js';

function commonReq(type: CommonCapabilityRequest['type'], objective = 'do it'): CommonCapabilityRequest {
  return {
    taskId: 't',
    type,
    providerId: 'codex',
    objective,
    context: { objective },
    executionMode: 'foreground',
    accessMode: type === 'delegate' ? 'read-only' : 'read-only',
    timeoutMs: 1000,
  };
}

function nativeReq(capabilityId: string, input: unknown = {}): NativeCapabilityRequest {
  return { taskId: 't', providerId: 'codex', capabilityId, input, executionMode: 'foreground', timeoutMs: 1000 };
}

describe('CodexProvider', () => {
  it('has id "codex" and declares common + native capabilities', () => {
    const p = new CodexProvider(new FakeCliRunner());
    expect(p.id).toBe('codex');
    expect(p.getCapabilities().common).toEqual(['review', 'challenge', 'delegate', 'consult']);
    expect(p.getCapabilities().native.map((n) => n.id)).toContain('apply-diff');
  });

  it('reports unavailable when the codex binary is absent', async () => {
    const p = new CodexProvider(new FakeCliRunner({ present: false }));
    const health = await p.healthCheck();
    expect(health.available).toBe(false);
    const avail = await p.getRuntimeAvailability();
    expect(avail.commonUnavailable).toContain('review');
    expect(avail.nativeUnavailable).toContain('apply-diff');
  });

  it('reports available when the binary is present', async () => {
    const p = new CodexProvider(new FakeCliRunner({ present: true }));
    expect((await p.healthCheck()).available).toBe(true);
    expect(await p.getRuntimeAvailability()).toEqual({});
  });

  it('runs review via `codex exec review` and returns the output as summary', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: 'Found 2 issues.', stderr: '', exitCode: 0 }),
    });
    const p = new CodexProvider(runner);
    const res = await p.executeCommon(commonReq('review'));
    expect(res.summary).toBe('Found 2 issues.');
    expect(runner.calls[0]!.args.slice(0, 2)).toEqual(['exec', 'review']);
  });

  it('runs delegate with a read-only sandbox by default', async () => {
    const runner = new FakeCliRunner();
    const p = new CodexProvider(runner);
    await p.executeCommon(commonReq('delegate'));
    expect(runner.calls[0]!.args).toContain('--sandbox');
    expect(runner.calls[0]!.args).toContain('read-only');
  });

  it('uses a workspace-write sandbox when access mode is workspace-write', async () => {
    const runner = new FakeCliRunner();
    const p = new CodexProvider(runner);
    await p.executeCommon({ ...commonReq('delegate'), accessMode: 'workspace-write' });
    expect(runner.calls[0]!.args).toContain('workspace-write');
  });

  it('throws PROVIDER_EXECUTION_FAILED on a non-zero exit', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: '', stderr: 'boom', exitCode: 1 }),
    });
    const p = new CodexProvider(runner);
    await expect(p.executeCommon(commonReq('review'))).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_FAILED',
    });
  });

  it('executes native apply-diff via `codex apply` and preserves the result', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: 'Applied patch.', stderr: '', exitCode: 0 }),
    });
    const p = new CodexProvider(runner);
    const res = await p.executeNative(nativeReq('apply-diff'));
    expect(runner.calls[0]!.args).toEqual(['apply']);
    expect(res.nativeResult).toMatchObject({ applied: true });
  });

  it('rejects an unknown native capability', async () => {
    const p = new CodexProvider(new FakeCliRunner());
    await expect(p.executeNative(nativeReq('transfer'))).rejects.toMatchObject({
      code: 'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
    });
  });

  it('does not advertise provider-level cancellation (honest)', () => {
    const p = new CodexProvider(new FakeCliRunner());
    expect(p.cancel).toBeUndefined();
  });
});
