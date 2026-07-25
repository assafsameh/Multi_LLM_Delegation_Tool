import type { NativeCapabilityDescriptor } from '../../src/core/capabilities/native-capability.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';
import type {
  CancelResult,
  CommonCapabilityRequest,
  LlmProvider,
  NativeCapabilityRequest,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
} from '../../src/core/providers/provider.js';

const APPLY_DIFF: NativeCapabilityDescriptor = {
  id: 'apply-diff',
  description: 'Apply a proposed diff (write).',
  accessMode: 'workspace-write',
  supportsBackground: false,
  supportsCancellation: false,
  resultType: 'json',
  stability: 'stable',
  redactionGuaranteed: true,
};

export interface CapableProviderOptions {
  id?: string;
  withApplyDiff?: boolean;
  applyBehavior?: 'ok' | 'fail-transient';
  failCommon?: string[];
  gateCommon?: string; // capability id whose executeCommon blocks until release()
  supportsCancel?: boolean;
  /** Advertise a native `session-import` capability (real session transfer). */
  withSessionImport?: boolean;
  sessionImportRedactionGuaranteed?: boolean;
}

/** Flexible test provider supporting all common capabilities (+ optional native apply-diff). */
export class CapableProvider implements LlmProvider {
  readonly id: string;
  applyCalls = 0;
  commonCalls: string[] = [];
  readonly started: Promise<void>;

  private readonly opts: CapableProviderOptions;
  private readonly failCommon: Set<string>;
  private gate: Promise<void>;
  private releaseGate!: () => void;
  private markStarted!: () => void;

  cancel?: (taskId: string) => Promise<CancelResult>;

  constructor(opts: CapableProviderOptions = {}) {
    this.id = opts.id ?? 'capable';
    this.opts = opts;
    this.failCommon = new Set(opts.failCommon ?? []);
    this.gate = new Promise<void>((r) => {
      this.releaseGate = r;
    });
    this.started = new Promise<void>((r) => {
      this.markStarted = r;
    });
    if (opts.supportsCancel) this.cancel = async () => ({ outcome: 'accepted' });
  }

  getCapabilities(): ProviderCapabilities {
    const native: NativeCapabilityDescriptor[] = [];
    if (this.opts.withApplyDiff) native.push(APPLY_DIFF);
    if (this.opts.withSessionImport) {
      native.push({
        id: 'session-import',
        description: 'Import a context package into a provider-side session.',
        accessMode: 'read-only',
        supportsBackground: false,
        supportsCancellation: false,
        resultType: 'session-ref',
        stability: 'experimental',
        redactionGuaranteed: this.opts.sessionImportRedactionGuaranteed ?? true,
      });
    }
    return { common: ['review', 'challenge', 'delegate', 'consult'], native };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { providerId: this.id, available: true };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    this.commonCalls.push(req.type);
    if (this.failCommon.has(req.type)) {
      throw new OrchestratorError('PROVIDER_EXECUTION_FAILED', `${req.type} failed`);
    }
    if (this.opts.gateCommon === req.type) {
      this.markStarted();
      await this.gate;
    }
    return { summary: `${req.type}: ok`, providerStatus: { ok: true } };
  }

  async executeNative(req: NativeCapabilityRequest): Promise<ProviderResponse> {
    if (req.capabilityId === 'session-import') {
      return {
        summary: 'session created',
        nativeResult: { sessionRef: 'sess-123' },
        providerStatus: { ok: true },
      };
    }
    if (req.capabilityId !== 'apply-diff') {
      throw new OrchestratorError('PROVIDER_NATIVE_CAPABILITY_NOT_FOUND', 'unknown native');
    }
    this.applyCalls += 1;
    if (this.opts.applyBehavior === 'fail-transient') {
      throw new OrchestratorError('PROVIDER_UNAVAILABLE', 'apply transiently failed');
    }
    return { summary: 'applied', nativeResult: { applied: true }, providerStatus: { ok: true } };
  }

  release(): void {
    this.releaseGate();
  }
}
