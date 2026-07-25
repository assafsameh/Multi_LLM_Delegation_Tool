import { describe, it, expect } from 'vitest';
import { VerificationEngine } from '../../src/core/verification/verification-engine.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { FakeProcessRunner, failResult, passResult } from '../support/fake-process-runner.js';
import type { ProcResult } from '../../src/core/verification/process-runner.js';

function engine(runner: FakeProcessRunner) {
  return new VerificationEngine(runner, {
    taskManager: new TaskManager(),
    workspaceRoot: '/ws',
    host: 'h',
    primaryAgent: 'x',
  });
}

const run = (e: VerificationEngine, commands: string[], extra: Record<string, unknown> = {}) =>
  e.run({ providerId: 'p', commands, source: 'explicit', timeoutMs: 10_000, ...extra });

describe('VerificationEngine', () => {
  it('reports not-attempted when there are no commands', async () => {
    const ev = await run(engine(new FakeProcessRunner()), []);
    expect(ev.attempted).toBe(false);
    expect(ev.overallOutcome).toBe('not_run');
    expect(ev.reason).toBe('verification-unavailable');
  });

  it('passes when the command exits 0 (exit-code driven, no LLM)', async () => {
    const ev = await run(engine(new FakeProcessRunner({ 'npm test': passResult() })), ['npm test']);
    expect(ev.overallOutcome).toBe('passed');
    expect(ev.commands[0]!.exitCode).toBe(0);
  });

  it('fails on a non-zero exit code', async () => {
    const ev = await run(engine(new FakeProcessRunner({ 'npm test': failResult() })), ['npm test']);
    expect(ev.overallOutcome).toBe('failed');
    expect(ev.commands[0]!.outcome).toBe('failed');
  });

  it('stops after the first failure by default (rest not_run)', async () => {
    const runner = new FakeProcessRunner({ a: failResult(), b: passResult() });
    const ev = await run(engine(runner), ['a', 'b']);
    expect(ev.commands.map((c) => c.outcome)).toEqual(['failed', 'not_run']);
    expect(runner.calls).toEqual([['a']]); // b never executed
  });

  it('continues after failure when configured', async () => {
    const runner = new FakeProcessRunner({ a: failResult(), b: passResult() });
    const ev = await run(engine(runner), ['a', 'b'], { continueAfterFailure: true });
    expect(ev.commands.map((c) => c.outcome)).toEqual(['failed', 'passed']);
  });

  it('marks a command timed_out', async () => {
    const timeout: ProcResult = { exitCode: null, stdout: '', stderr: '', timedOut: true, cancelled: false };
    const ev = await run(engine(new FakeProcessRunner({ slow: timeout })), ['slow']);
    expect(ev.commands[0]!.outcome).toBe('timed_out');
  });

  it('rejects a destructive command as a failed step (no execution)', async () => {
    const runner = new FakeProcessRunner();
    const ev = await run(engine(runner), ['rm -rf /']);
    expect(ev.commands[0]!.outcome).toBe('failed');
    expect(runner.calls).toEqual([]); // never executed
  });

  it('redacts secrets in captured output', async () => {
    const leaky: ProcResult = {
      exitCode: 0,
      stdout: 'token eyJa.eyJb.sigC ok',
      stderr: '',
      timedOut: false,
      cancelled: false,
    };
    const ev = await run(engine(new FakeProcessRunner({ 'npm test': leaky })), ['npm test']);
    expect(ev.commands[0]!.stdoutSummary).toContain('«redacted:token»');
    expect(ev.commands[0]!.stdoutSummary).not.toContain('eyJa.eyJb.sigC');
  });
});
