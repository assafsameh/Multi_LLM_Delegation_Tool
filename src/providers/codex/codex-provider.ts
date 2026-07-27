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
import { CodexSessionAdapter, type CodexSandbox } from './session-adapter.js';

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

const SESSION_APPLY: NativeCapabilityDescriptor = {
  id: 'session-apply',
  description:
    'Apply the remediation proposed earlier in the SAME Codex session — resumes the thread with a workspace-write sandbox and lets Codex edit the files.',
  accessMode: 'workspace-write',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'experimental',
  runtimeRequirements: { requiresGitRepository: true },
  redactionGuaranteed: true,
};

export interface CodexProviderOptions {
  model?: string;
  cwd?: string;
}

interface SessionState {
  threadId: string;
}

/**
 * Provider backed by the Codex CLI (audited against 0.145.0). Supports provider-native
 * session affinity: when a request carries a `workflowRunId`, common capabilities create/resume
 * one Codex thread for that run, and the native `session-apply` capability resumes that thread
 * with a workspace-write sandbox to apply the proposed fix in-session. All Codex specifics live
 * here — the Workflow Engine never sees a thread id.
 */
export class CodexProvider implements LlmProvider {
  readonly id = 'codex';
  readonly auth = { kind: 'cli-login' as const, setupCommand: 'codex login' };

  private readonly capabilities: ProviderCapabilities = {
    common: [...COMMON],
    native: [APPLY_DIFF, SESSION_APPLY],
  };
  private readonly session: CodexSessionAdapter;
  private readonly sessions = new Map<string, SessionState>();

  constructor(
    private readonly runner: CliRunner,
    private readonly options: CodexProviderOptions = {},
  ) {
    this.session = new CodexSessionAdapter(runner, options);
  }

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
    return {
      commonUnavailable: [...COMMON],
      nativeUnavailable: [APPLY_DIFF.id, SESSION_APPLY.id],
    };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    // Session-affinity path: reuse ONE Codex thread across a workflow run.
    if (req.workflowRunId) {
      return this.executeInSession(req);
    }
    // Stateless path (plain /ai:review etc.).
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
    if (req.capabilityId === 'session-apply') return this.executeSessionApply(req);
    if (req.capabilityId !== APPLY_DIFF.id) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_NOT_FOUND',
        `Unknown native capability '${req.capabilityId}' on codex`,
      );
    }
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

  // No provider-level cancel command; cancellation is via the AbortSignal (subprocess kill).

  private async executeInSession(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    const runId = req.workflowRunId!;
    const sandbox = sandboxFor(req.accessMode);
    const prompt = promptFor(req);
    const call = { timeoutMs: req.timeoutMs, ...(req.signal ? { signal: req.signal } : {}) };
    const existing = this.sessions.get(runId);
    if (!existing) {
      const created = await this.session.create(prompt, sandbox, call);
      this.sessions.set(runId, { threadId: created.sessionRef });
      return {
        summary: created.text,
        providerStatus: { sessionRef: created.sessionRef, sessionMode: 'new-session', sessionReused: false },
      };
    }
    const resumed = await this.session.resume(existing.threadId, prompt, sandbox, call);
    return {
      summary: resumed.text,
      providerStatus: {
        sessionRef: resumed.sessionRef,
        sessionMode: 'resumed-session',
        sessionReused: true,
      },
    };
  }

  private async executeSessionApply(req: NativeCapabilityRequest): Promise<ProviderResponse> {
    if (!req.workflowRunId) {
      throw new OrchestratorError(
        'PROVIDER_SESSION_UNAVAILABLE',
        'session-apply requires a workflow run with an existing Codex session',
      );
    }
    const session = this.sessions.get(req.workflowRunId);
    if (!session) {
      // No thread for THIS run → no in-session patch to apply (patch/session correlation).
      throw new OrchestratorError(
        'PROVIDER_PATCH_UNAVAILABLE',
        'No Codex session for this workflow run — run diagnose/propose first',
      );
    }
    const call = { timeoutMs: req.timeoutMs, ...(req.signal ? { signal: req.signal } : {}) };
    // Access escalation via the provider's own mechanism: resume the SAME thread with a
    // workspace-write sandbox. Only reached with explicit write authorization upstream.
    const applied = await this.session.resume(
      session.threadId,
      'Apply the remediation you proposed by editing the files in this workspace now. Then briefly confirm what changed.',
      'workspace-write',
      call,
    );
    return {
      summary: applied.text,
      nativeResult: {
        applied: true,
        sessionRef: session.threadId,
        sessionMode: 'resumed-session',
        sessionReused: true,
      },
      providerStatus: { sessionRef: session.threadId },
    };
  }

  private buildCommonArgs(req: CommonCapabilityRequest): string[] {
    const model = this.options.model ? ['-m', this.options.model] : [];
    if (req.type === 'review') {
      // `codex exec review` is read-only by design and does NOT accept --sandbox.
      return ['exec', 'review', ...model, req.objective];
    }
    return ['exec', '--sandbox', sandboxFor(req.accessMode), ...model, promptFor(req)];
  }

  private execOptions(timeoutMs: number, signal?: AbortSignal): CliExecOptions {
    return {
      timeoutMs,
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      ...(signal ? { signal } : {}),
    };
  }
}

function sandboxFor(accessMode: AccessMode): CodexSandbox {
  return accessMode === 'workspace-write' ? 'workspace-write' : 'read-only';
}

function promptFor(req: CommonCapabilityRequest): string {
  switch (req.type) {
    case 'review':
      return `Perform an independent code review focused on correctness, regressions, security, testing, maintainability, and architecture.\n\n${req.objective}`;
    case 'challenge':
      return `Adversarially challenge the following. Surface hidden assumptions, failure modes, edge cases, and alternative designs.\n\n${req.objective}`;
    case 'consult':
      return `Provide a focused second opinion on the following question.\n\n${req.objective}`;
    case 'delegate':
      return req.objective;
  }
}
