import type { CommonCapabilityId } from '../../core/capabilities/types.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
  RuntimeAvailability,
} from '../../core/providers/provider.js';
import type { CliExecOptions, CliRunner } from '../../transports/cli/cli-runner.js';

const COMMON: CommonCapabilityId[] = ['review', 'challenge', 'delegate', 'consult'];

export interface ClaudeProviderOptions {
  model?: string;
  cwd?: string;
}

/**
 * Provider backed by the Claude CLI (`claude -p`), audited against CLI 2.1.170. Each
 * invocation spawns a fresh `claude -p` process — a genuinely separate session, so it is
 * independent from the primary Claude Code session (never the current session in-process).
 * Native capabilities (`--agents`, `--resume`) are candidates pending live verification and
 * are intentionally not advertised yet (honest asymmetry vs Codex).
 */
export class ClaudeProvider implements LlmProvider {
  readonly id = 'claude';
  readonly auth = { kind: 'session' as const };

  private readonly capabilities: ProviderCapabilities = { common: [...COMMON], native: [] };

  constructor(
    private readonly runner: CliRunner,
    private readonly options: ClaudeProviderOptions = {},
  ) {}

  getCapabilities(): ProviderCapabilities {
    return this.capabilities;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const available = await this.runner.exists();
    return available
      ? { providerId: this.id, available: true }
      : { providerId: this.id, available: false, reason: 'claude CLI not found' };
  }

  async getRuntimeAvailability(): Promise<RuntimeAvailability> {
    if (await this.runner.exists()) return {};
    return { commonUnavailable: [...COMMON] };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    const args = this.buildArgs(req);
    const result = await this.runner.exec(args, this.execOptions(req.timeoutMs, req.signal));
    if (result.exitCode !== 0) {
      throw new OrchestratorError(
        'PROVIDER_EXECUTION_FAILED',
        `claude exited ${result.exitCode}: ${result.stderr.trim()}`,
      );
    }
    return { summary: result.stdout.trim(), providerStatus: { exitCode: result.exitCode } };
  }

  // No provider-level cancel command exists; cancellation is via AbortSignal. Honest.

  private buildArgs(req: CommonCapabilityRequest): string[] {
    const model = this.options.model ? ['--model', this.options.model] : [];
    return ['-p', ...model, promptFor(req)];
  }

  private execOptions(timeoutMs: number, signal?: AbortSignal): CliExecOptions {
    return {
      timeoutMs,
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      ...(signal ? { signal } : {}),
    };
  }
}

function promptFor(req: CommonCapabilityRequest): string {
  switch (req.type) {
    case 'review':
      return `Perform an independent code review. Focus on correctness, regressions, security, testing, maintainability, and architecture.\n\n${req.objective}`;
    case 'challenge':
      return `Adversarially challenge the following. Surface hidden assumptions, failure modes, edge cases, and alternative designs.\n\n${req.objective}`;
    case 'consult':
      return `Provide a focused second opinion on the following question.\n\n${req.objective}`;
    case 'delegate':
      return req.objective;
  }
}
