import type { ErrorCode } from '../../core/errors/error-codes.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import type { CliExecOptions, CliRunner } from '../../transports/cli/cli-runner.js';

export type CodexSandbox = 'read-only' | 'workspace-write';

export interface CodexSessionResult {
  sessionRef: string;
  text: string;
}

export interface CodexSessionAdapterOptions {
  model?: string;
  cwd?: string;
}

export interface CodexCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Encapsulates the VERIFIED Codex CLI session protocol (codex-cli 0.145.0):
 *   create : `codex exec --json --sandbox <mode> "<prompt>"` → thread.started.thread_id + agent_message
 *   resume : `codex exec --json --sandbox <mode> resume <threadId> "<prompt>"`
 * All Codex-specific session details live here, never in the Workflow Engine.
 */
export class CodexSessionAdapter {
  constructor(
    private readonly runner: CliRunner,
    private readonly options: CodexSessionAdapterOptions = {},
  ) {}

  async create(prompt: string, sandbox: CodexSandbox, call: CodexCallOptions = {}): Promise<CodexSessionResult> {
    const args = ['exec', '--json', '--sandbox', sandbox, ...this.modelArgs(), prompt];
    return this.run(args, call, 'PROVIDER_SESSION_CREATE_FAILED', true);
  }

  async resume(
    sessionRef: string,
    prompt: string,
    sandbox: CodexSandbox,
    call: CodexCallOptions = {},
  ): Promise<CodexSessionResult> {
    const args = ['exec', '--json', '--sandbox', sandbox, ...this.modelArgs(), 'resume', sessionRef, prompt];
    const result = await this.run(args, call, 'PROVIDER_SESSION_RESUME_FAILED', false);
    // Resume echoes the same thread id; fall back to the requested ref if absent.
    return { sessionRef: result.sessionRef || sessionRef, text: result.text };
  }

  private modelArgs(): string[] {
    return this.options.model ? ['-m', this.options.model] : [];
  }

  private async run(
    args: string[],
    call: CodexCallOptions,
    failureCode: ErrorCode,
    requireThreadId: boolean,
  ): Promise<CodexSessionResult> {
    const execOptions: CliExecOptions = {
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      ...(call.signal ? { signal: call.signal } : {}),
      ...(call.timeoutMs !== undefined ? { timeoutMs: call.timeoutMs } : {}),
    };
    const result = await this.runner.exec(args, execOptions);
    if (result.exitCode !== 0) {
      throw new OrchestratorError(failureCode, `codex session op exited ${result.exitCode}: ${result.stderr.trim()}`);
    }
    const parsed = parseCodexJsonl(result.stdout);
    if (requireThreadId && !parsed.sessionRef) {
      throw new OrchestratorError(failureCode, 'codex did not report a thread id');
    }
    return { sessionRef: parsed.sessionRef ?? '', text: parsed.text };
  }
}

interface ParsedCodex {
  sessionRef?: string;
  text: string;
}

/** Parses codex `--json` JSONL: thread.started.thread_id + the last agent_message text. */
export function parseCodexJsonl(stdout: string): ParsedCodex {
  let sessionRef: string | undefined;
  let text = '';
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') {
      sessionRef = event.thread_id;
    }
    if (event.type === 'item.completed') {
      const item = event.item as { type?: string; text?: string } | undefined;
      if (item?.type === 'agent_message' && typeof item.text === 'string') text = item.text;
    }
  }
  return sessionRef !== undefined ? { sessionRef, text } : { text };
}
