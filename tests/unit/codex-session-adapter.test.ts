import { describe, it, expect } from 'vitest';
import { CodexSessionAdapter } from '../../src/providers/codex/session-adapter.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';

const jsonl = (threadId: string, text: string) =>
  [
    JSON.stringify({ type: 'thread.started', thread_id: threadId }),
    JSON.stringify({ type: 'turn.started' }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }),
    JSON.stringify({ type: 'turn.completed' }),
  ].join('\n');

describe('CodexSessionAdapter', () => {
  it('creates a session and returns the real thread id + final message', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: jsonl('thread-1', 'diagnosis'), stderr: '', exitCode: 0 }),
    });
    const adapter = new CodexSessionAdapter(runner);
    const res = await adapter.create('diagnose this', 'read-only');
    expect(res.sessionRef).toBe('thread-1');
    expect(res.text).toBe('diagnosis');
    // create uses `codex exec --json --sandbox read-only <prompt>` (no resume)
    expect(runner.calls[0]!.args.slice(0, 4)).toEqual(['exec', '--json', '--sandbox', 'read-only']);
    expect(runner.calls[0]!.args).not.toContain('resume');
  });

  it('resumes the same session (flags before the resume subcommand)', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: jsonl('thread-1', 'proposal'), stderr: '', exitCode: 0 }),
    });
    const adapter = new CodexSessionAdapter(runner);
    const res = await adapter.resume('thread-1', 'propose a fix', 'read-only');
    expect(res.sessionRef).toBe('thread-1');
    expect(res.text).toBe('proposal');
    const args = runner.calls[0]!.args;
    expect(args).toContain('resume');
    expect(args.indexOf('--sandbox')).toBeLessThan(args.indexOf('resume')); // flags first
    expect(args).toContain('thread-1');
  });

  it('applies via a resumed workspace-write session', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({ stdout: jsonl('thread-1', 'applied the fix'), stderr: '', exitCode: 0 }),
    });
    const res = await new CodexSessionAdapter(runner).resume('thread-1', 'apply the fix', 'workspace-write');
    expect(res.text).toBe('applied the fix');
    expect(runner.calls[0]!.args).toContain('workspace-write');
  });

  it('throws PROVIDER_SESSION_CREATE_FAILED on a non-zero create exit', async () => {
    const runner = new FakeCliRunner({ responder: () => ({ stdout: '', stderr: 'boom', exitCode: 1 }) });
    await expect(new CodexSessionAdapter(runner).create('x', 'read-only')).rejects.toMatchObject({
      code: 'PROVIDER_SESSION_CREATE_FAILED',
    });
  });

  it('throws PROVIDER_SESSION_RESUME_FAILED on a non-zero resume exit', async () => {
    const runner = new FakeCliRunner({ responder: () => ({ stdout: '', stderr: 'gone', exitCode: 2 }) });
    await expect(
      new CodexSessionAdapter(runner).resume('thread-x', 'y', 'read-only'),
    ).rejects.toMatchObject({ code: 'PROVIDER_SESSION_RESUME_FAILED' });
  });

  it('throws PROVIDER_SESSION_CREATE_FAILED when no thread id is emitted', async () => {
    const runner = new FakeCliRunner({
      responder: () => ({
        stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } }),
        stderr: '',
        exitCode: 0,
      }),
    });
    await expect(new CodexSessionAdapter(runner).create('x', 'read-only')).rejects.toMatchObject({
      code: 'PROVIDER_SESSION_CREATE_FAILED',
    });
  });
});
