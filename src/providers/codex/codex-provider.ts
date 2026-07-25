import type { NativeCapabilityDescriptor } from '../../core/capabilities/native-capability.js';
import type { AccessMode, CommonCapabilityId } from '../../core/capabilities/types.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  NativeCapabilityRequest,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
  RuntimeAvailability,
} from '../../core/providers/provider.js';
import type { CliExecOptions, CliRunner } from '../../transports/cli/cli-runner.js';

const COMMON: CommonCapabilityId[] = ['review', 'challenge', 'delegate', 'consult'];

const APPLY_DIFF: NativeCapabilityDescriptor = {
  id: 'apply-diff',
  description: 'Apply the latest Codex agent diff to the working tree via `git apply` (codex apply).',
  accessMode: 'workspace-write',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'stable',
  runtimeRequirements: { requiresGitRepository: true },
  redactionGuaranteed: true,
};

export interface CodexProviderOptions {
  model?: string;
  cwd?: string;
}

/**
 * Provider backed by the Codex CLI (`codex exec ...`), audited against CLI 0.145.0.
 * Common review/challenge/delegate/consult map to `codex exec`; the verified native
 * `apply-diff` maps to `codex apply`. No `transfer`/`rescue` exist in the CLI, so none
 * are advertised. All Codex-specific logic stays in this provider (no core branching).
 */
export class CodexProvider implements LlmProvider {
  readonly id = 'codex';

  private readonly capabilities: ProviderCapabilities = {
    common: [...COMMON],
    native: [APPLY_DIFF],
  };

  constructor(
    private readonly runner: CliRunner,
    private readonly options: CodexProviderOptions = {},
  ) {}

  getCapabilities(): ProviderCapabilities {
    return this.capabilities;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const available = await this.runner.exists();
    return available
      ? { providerId: this.id, available: true }
      : { providerId: this.id, available: false, reason: 'codex CLI not found' };
  }

  async getRuntimeAvailability(): Promise<RuntimeAvailability> {
    if (await this.runner.exists()) return {};
    return { commonUnavailable: [...COMMON], nativeUnavailable: [APPLY_DIFF.id] };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    const args = this.buildCommonArgs(req);
    const result = await this.runner.exec(args, this.execOptions(req.timeoutMs, req.signal));
    if (result.exitCode !== 0) {
      throw new OrchestratorError(
        'PROVIDER_EXECUTION_FAILED',
        `codex exited ${result.exitCode}: ${result.stderr.trim()}`,
      );
    }
    return { summary: result.stdout.trim(), providerStatus: { exitCode: result.exitCode } };
  }

  async executeNative(req: NativeCapabilityRequest): Promise<ProviderResponse> {
    const descriptor = this.capabilities.native.find((d) => d.id === req.capabilityId);
    if (!descriptor) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
        `Unknown native capability '${req.capabilityId}' on codex`,
      );
    }
    // apply-diff → `codex apply`
    const result = await this.runner.exec(['apply'], this.execOptions(req.timeoutMs, req.signal));
    if (result.exitCode !== 0) {
      throw new OrchestratorError(
        'PROVIDER_EXECUTION_FAILED',
        `codex apply exited ${result.exitCode}: ${result.stderr.trim()}`,
      );
    }
    return {
      summary: result.stdout.trim(),
      nativeResult: { applied: true, output: result.stdout },
      providerStatus: { exitCode: result.exitCode },
    };
  }

  // No provider-level cancel command exists in the Codex CLI; cancellation is via the
  // AbortSignal (subprocess kill). `cancel` is intentionally undefined (honest).

  private buildCommonArgs(req: CommonCapabilityRequest): string[] {
    const model = this.options.model ? ['-m', this.options.model] : [];
    switch (req.type) {
      case 'review':
        // `codex exec review` is read-only by design and does NOT accept --sandbox.
        return ['exec', 'review', ...model, req.objective];
      case 'challenge':
        return [
          'exec',
          '--sandbox',
          'read-only',
          ...model,
          `Adversarially challenge the following. Surface hidden assumptions, failure modes, edge cases, and alternative designs.\n\n${req.objective}`,
        ];
      case 'consult':
        return [
          'exec',
          '--sandbox',
          'read-only',
          ...model,
          `Provide a focused second opinion on the following question.\n\n${req.objective}`,
        ];
      case 'delegate':
        return ['exec', '--sandbox', sandboxFor(req.accessMode), ...model, req.objective];
    }
  }

  private execOptions(timeoutMs: number, signal?: AbortSignal): CliExecOptions {
    return {
      timeoutMs,
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      ...(signal ? { signal } : {}),
    };
  }
}

function sandboxFor(accessMode: AccessMode): string {
  return accessMode === 'workspace-write' ? 'workspace-write' : 'read-only';
}
