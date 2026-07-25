import { describe, it, expect } from 'vitest';
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import type { CliExecOptions } from '../../src/transports/cli/cli-runner.js';
import type {
  CommonCapabilityRequest,
  NativeCapabilityRequest,
} from '../../src/core/providers/provider.js';

const jsonl = (threadId: string, text: string) =>
  [
    JSON.stringify({ type: 'thread.started', thread_id: threadId }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
  ].join('\n');

/** Emits a stable thread id on create and echoes the resumed id on resume. */
function sessionRunner() {
  return new FakeCliRunner({
    responder: (args: string[]) => {
      const ri = args.indexOf('resume');
      if (ri >= 0) {
        return { stdout: jsonl(args[ri + 1]!, 'resumed'), stderr: '', exitCode: 0 };
      }
      return { stdout: jsonl('thread-abc', 'created'), stderr: '', exitCode: 0 };
    },
  });
}

function commonReq(overrides: Partial<CommonCapabilityRequest> = {}): CommonCapabilityRequest {
  return {
    taskId: 't',
    type: 'delegate',
    providerId: 'codex',
    objective: 'do it',
    context: { objective: 'do it' },
    executionMode: 'foreground',
    accessMode: 'read-only',
    timeoutMs: 1000,
    ...overrides,
  };
}

function nativeReq(overrides: Partial<NativeCapabilityRequest> = {}): NativeCapabilityRequest {
  return {
    taskId: 't',
    providerId: 'codex',
    capabilityId: 'session-apply',
    input: {},
    executionMode: 'foreground',
    timeoutMs: 1000,
    ...overrides,
  };
}

describe('CodexProvider session affinity', () => {
  it('creates a session on the first workflow-run call, resumes on the next', async () => {
    const runner = sessionRunner();
    const p = new CodexProvider(runner);
    const first = await p.executeCommon(commonReq({ workflowRunId: 'run-1' }));
    const second = await p.executeCommon(commonReq({ workflowRunId: 'run-1', type: 'review' }));
    expect((first.providerStatus as Record<string, unknown>).sessionMode).toBe('new-session');
    expect((second.providerStatus as Record<string, unknown>).sessionMode).toBe('resumed-session');
    expect((second.providerStatus as Record<string, unknown>).sessionRef).toBe('thread-abc');
    // first call = create (no resume), second = resume of thread-abc
    expect(runner.calls[0]!.args).not.toContain('resume');
    expect(runner.calls[1]!.args).toContain('resume');
    expect(runner.calls[1]!.args).toContain('thread-abc');
  });

  it('runs stateless (no session) when there is no workflowRunId', async () => {
    const runner = sessionRunner();
    await new CodexProvider(runner).executeCommon(commonReq({ type: 'review' }));
    expect(runner.calls[0]!.args.slice(0, 2)).toEqual(['exec', 'review']); // stateless path
  });

  it('session-apply resumes the SAME thread with a workspace-write sandbox', async () => {
    const runner = sessionRunner();
    const p = new CodexProvider(runner);
    await p.executeCommon(commonReq({ workflowRunId: 'run-1' })); // creates thread-abc
    const res = await p.executeNative(nativeReq({ workflowRunId: 'run-1' }));
    expect((res.nativeResult as Record<string, unknown>).applied).toBe(true);
    expect((res.nativeResult as Record<string, unknown>).sessionRef).toBe('thread-abc');
    const applyArgs = runner.calls[1]!.args;
    expect(applyArgs).toContain('resume');
    expect(applyArgs).toContain('thread-abc');
    expect(applyArgs).toContain('workspace-write');
  });

  it('session-apply without a workflow run → PROVIDER_SESSION_UNAVAILABLE', async () => {
    await expect(new CodexProvider(sessionRunner()).executeNative(nativeReq())).rejects.toMatchObject({
      code: 'PROVIDER_SESSION_UNAVAILABLE',
    });
  });

  it('session-apply for a run with no session → PROVIDER_PATCH_UNAVAILABLE (patch/session correlation)', async () => {
    const p = new CodexProvider(sessionRunner());
    await p.executeCommon(commonReq({ workflowRunId: 'run-1' })); // session only for run-1
    await expect(p.executeNative(nativeReq({ workflowRunId: 'run-2' }))).rejects.toMatchObject({
      code: 'PROVIDER_PATCH_UNAVAILABLE',
    });
  });

  it('session-apply passes the abort signal through for cancellation', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const runner = new FakeCliRunner({
      responder: (args: string[], opts: CliExecOptions) => {
        seen.push(opts.signal);
        const ri = args.indexOf('resume');
        return { stdout: jsonl(ri >= 0 ? args[ri + 1]! : 'thread-abc', 'ok'), stderr: '', exitCode: 0 };
      },
    });
    const p = new CodexProvider(runner);
    const controller = new AbortController();
    await p.executeCommon(commonReq({ workflowRunId: 'run-1' }));
    await p.executeNative(nativeReq({ workflowRunId: 'run-1', signal: controller.signal }));
    expect(seen[1]).toBe(controller.signal);
  });
});
