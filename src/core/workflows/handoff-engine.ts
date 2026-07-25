import type { CapabilityDiscovery } from '../capabilities/capability-discovery.js';
import type { CommonCapabilityEngine } from '../capabilities/common-engine.js';
import type { NativeCapabilityEngine } from '../capabilities/native-engine.js';
import { buildContext, type RawContext } from '../context/context-builder.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import { buildExecutionIdentity } from '../providers/execution-identity.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';
import type { ExecutionIdentity } from '../results/result.js';

/** Native capability ids that represent a genuine provider-side session import/transfer. */
const SESSION_TRANSFER_CAPABILITY_IDS = ['session-import', 'session-transfer'];

export type HandoffMode = 'context-only' | 'new-provider-session' | 'native-session-transfer';

export type HandoffRequestMode = 'auto' | HandoffMode;

export interface HandoffRequest {
  providerId: string;
  objective: string;
  context?: RawContext;
  /**
   * 'auto' (default) prefers native transfer then a new session; 'context-only' packages
   * without delivering; an explicit achieved-mode requests exactly that mode and fails
   * transparently if it cannot be achieved (never a false claim).
   */
  mode?: HandoffRequestMode;
  allowUnredacted?: boolean;
  timeoutMs?: number;
}

export interface HandoffResult {
  workflowId: 'handoff';
  sourceHost: string;
  primaryAgent: string;
  targetProvider: string;
  achievedMode: HandoffMode;
  providerSessionRef?: string;
  contextItems: string[];
  redaction: 'redacted' | 'unredacted-opt-in';
  status: 'completed' | 'failed';
  summary: string;
  /** The delivered session's acknowledgement/first response (advisory), when delivered. */
  deliverySummary?: string;
  metadata: { execution: ExecutionIdentity; durationMs: number; advisory: true };
}

export interface HandoffEngineDeps {
  providers: ProviderRegistry;
  discovery: CapabilityDiscovery;
  common: CommonCapabilityEngine;
  native: NativeCapabilityEngine;
  host: string;
  primaryAgent: string;
}

/**
 * Transfers useful working context to another provider as honestly as possible, reporting
 * the ACHIEVED mode (context-only / new-provider-session / native-session-transfer). Never
 * claims a stronger mode than actually achieved; native session transfer is used only when
 * the provider genuinely advertises a session-import capability. Reuses the redaction
 * boundary and preserves execution-identity/independence honesty. Host ≠ provider.
 */
export class HandoffEngine {
  constructor(private readonly deps: HandoffEngineDeps) {}

  async run(request: HandoffRequest): Promise<HandoffResult> {
    this.deps.providers.require(request.providerId);
    const discovered = await this.deps.discovery.discoverProvider(request.providerId);
    if (!discovered.available) {
      throw new OrchestratorError('PROVIDER_UNAVAILABLE', `Provider '${request.providerId}' is unavailable`);
    }

    const execution = buildExecutionIdentity({
      host: this.deps.host,
      primaryAgent: this.deps.primaryAgent,
      provider: request.providerId,
    });
    const start = Date.now();

    // Extract only the transferable context, redacted at the boundary.
    const pkg = buildContext(request.objective, request.context ?? {});
    const contextItems = Object.keys(pkg);

    let achievedMode: HandoffMode = 'context-only';
    let providerSessionRef: string | undefined;
    let redaction: 'redacted' | 'unredacted-opt-in' = 'redacted';
    let deliverySummary: string | undefined;

    const requested: HandoffRequestMode = request.mode ?? 'auto';
    if (requested !== 'context-only') {
      const sessionCap = discovered.native.find((n) =>
        SESSION_TRANSFER_CAPABILITY_IDS.includes(n.id),
      );

      // Explicit native request but the provider advertises no session-import → fail truthfully.
      if (requested === 'native-session-transfer' && !sessionCap) {
        throw new OrchestratorError(
          'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED',
          `Provider '${request.providerId}' advertises no native session-import capability`,
        );
      }

      const tryNative =
        (requested === 'auto' || requested === 'native-session-transfer') && sessionCap;
      if (tryNative) {
        try {
          const res = await this.deps.native.run({
            providerId: request.providerId,
            capabilityId: sessionCap.id,
            input: {},
            nativeContext: pkg,
            ...(request.allowUnredacted !== undefined ? { allowUnredacted: request.allowUnredacted } : {}),
          });
          achievedMode = 'native-session-transfer';
          redaction = request.allowUnredacted ? 'unredacted-opt-in' : 'redacted';
          const ref = (res.nativeResult as { sessionRef?: string } | undefined)?.sessionRef;
          if (ref) providerSessionRef = ref;
        } catch (e) {
          const redactionBlocked =
            e instanceof OrchestratorError &&
            e.code === 'PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING';
          // Explicit native request that cannot guarantee redaction → fail truthfully.
          if (requested === 'native-session-transfer' || !redactionBlocked) throw e;
          // 'auto' → fall through to a new provider session (redacted).
        }
      }

      if (achievedMode !== 'native-session-transfer') {
        if (discovered.common.includes('consult')) {
          const delivered = await this.deps.common.run({
            type: 'consult',
            providerId: request.providerId,
            objective: `Context handoff. Acknowledge and summarize the transferred objective and next action.\n\n${pkg.objective}`,
            ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
          });
          achievedMode = 'new-provider-session';
          providerSessionRef = execution.executionToken;
          if (delivered.summary !== undefined) deliverySummary = delivered.summary;
        } else if (requested === 'new-provider-session') {
          throw new OrchestratorError(
            'PROVIDER_CAPABILITY_UNSUPPORTED',
            `Provider '${request.providerId}' cannot create a new session (no consult capability)`,
          );
        }
      }
    }

    return {
      workflowId: 'handoff',
      sourceHost: this.deps.host,
      primaryAgent: this.deps.primaryAgent,
      targetProvider: request.providerId,
      achievedMode,
      ...(providerSessionRef !== undefined ? { providerSessionRef } : {}),
      contextItems,
      redaction,
      status: 'completed',
      summary: `Handoff to '${request.providerId}' achieved mode: ${achievedMode}.`,
      ...(deliverySummary !== undefined ? { deliverySummary } : {}),
      metadata: { execution, durationMs: Date.now() - start, advisory: true },
    };
  }
}
