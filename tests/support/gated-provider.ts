import type {
  CancelResult,
  LlmProvider,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
} from '../../src/core/providers/provider.js';

/**
 * A provider whose `executeCommon` blocks until `release()` is called, so tests can
 * cancel a workflow while a step is genuinely in-flight. Cancellation support is
 * configurable to exercise both the supported and unsupported paths.
 */
export class GatedProvider implements LlmProvider {
  readonly id: string;
  execCount = 0;
  readonly started: Promise<void>;

  private gate: Promise<void>;
  private releaseGate!: () => void;
  private markStarted!: () => void;

  cancel?: (taskId: string) => Promise<CancelResult>;

  constructor(opts: { id?: string; supportsCancel?: boolean } = {}) {
    this.id = opts.id ?? 'gated';
    this.gate = new Promise<void>((r) => {
      this.releaseGate = r;
    });
    this.started = new Promise<void>((r) => {
      this.markStarted = r;
    });
    if (opts.supportsCancel) {
      this.cancel = async () => ({ outcome: 'accepted' });
    }
  }

  getCapabilities(): ProviderCapabilities {
    return { common: ['review', 'challenge', 'delegate', 'consult'], native: [] };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { providerId: this.id, available: true };
  }

  async executeCommon(): Promise<ProviderResponse> {
    this.execCount += 1;
    this.markStarted();
    await this.gate;
    return { summary: 'done' };
  }

  release(): void {
    this.releaseGate();
  }
}
