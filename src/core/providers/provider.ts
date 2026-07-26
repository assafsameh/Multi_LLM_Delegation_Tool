import type {
  AccessMode,
  CommonCapabilityId,
  ExecutionMode,
} from '../capabilities/types.js';
import type { NativeCapabilityDescriptor } from '../capabilities/native-capability.js';
import type { Finding } from '../results/finding.js';

/** What a provider advertises (FR-014: only currently-available entries). */
export interface ProviderCapabilities {
  common: CommonCapabilityId[];
  native: NativeCapabilityDescriptor[];
}

export interface ProviderHealth {
  providerId: string;
  available: boolean;
  reason?: string;
}

export interface TaskContext {
  objective: string;
  diff?: string;
  changedFiles?: string[];
  relevantTests?: string;
  specs?: string;
  architectureDocs?: string;
  testFailures?: string;
  priorFindings?: string;
}

export interface CommonCapabilityRequest {
  taskId: string;
  type: CommonCapabilityId;
  providerId: string;
  objective: string;
  context: TaskContext;
  executionMode: ExecutionMode;
  accessMode: AccessMode;
  timeoutMs: number;
  /** Abort signal from the TaskManager; providers that spawn processes SHOULD honor it. */
  signal?: AbortSignal;
  /**
   * Opaque per-workflow-run id. Providers MAY use it for provider-native session affinity
   * (e.g. Codex thread reuse). The orchestrator never interprets it.
   */
  workflowRunId?: string;
}

export interface NativeCapabilityRequest {
  taskId: string;
  providerId: string;
  capabilityId: string;
  input: unknown;
  /** Optional provider-specific context, already through the redaction boundary. */
  context?: unknown;
  executionMode: ExecutionMode;
  timeoutMs: number;
  /** Abort signal from the TaskManager; providers that spawn processes SHOULD honor it. */
  signal?: AbortSignal;
  /** Opaque per-workflow-run id for provider-native session affinity (see CommonCapabilityRequest). */
  workflowRunId?: string;
}

/** Raw provider output, before normalization into the common envelope. */
export interface ProviderResponse {
  summary?: string;
  findings?: Finding[];
  nativeResult?: unknown;
  providerStatus?: unknown;
}

/**
 * Advertised capability ids that are NOT currently available in this runtime
 * (e.g. missing CLI version, transport, or authentication). Reported by the provider
 * because only it knows its runtime; discovery uses it to avoid false advertisement
 * (FR-014).
 */
export interface RuntimeAvailability {
  commonUnavailable?: string[];
  nativeUnavailable?: string[];
}

/** Cancellation outcomes are distinct and MUST NOT be conflated (FR-025). */
export type CancelResult =
  | { outcome: 'waiting-stopped' }
  | { outcome: 'requested' }
  | { outcome: 'accepted' }
  | { outcome: 'process-terminated' }
  | { outcome: 'unsupported' };

/**
 * Declarative description of how a provider authenticates. Onboarding is data, not code:
 * `/ai:setup` renders guidance from this descriptor. The orchestrator NEVER reads, stores,
 * or transmits a credential value — it only points the user at the provider-native mechanism.
 */
export interface ProviderAuth {
  kind: 'cli-login' | 'env' | 'session';
  /** Environment variable holding the credential (kind: 'env'). */
  envVar?: string;
  /** Native login command the user runs themselves (kind: 'cli-login'). */
  setupCommand?: string;
  /** Optional documentation URL. */
  helpUrl?: string;
}

/** Minimal base contract implemented by every provider (contracts/provider-contract.md). */
export interface LlmProvider {
  readonly id: string;
  /** How this provider authenticates (declarative; see ProviderAuth). */
  readonly auth?: ProviderAuth;
  getCapabilities(): ProviderCapabilities;
  healthCheck(): Promise<ProviderHealth>;
  /** Optional: report advertised capabilities that are currently unavailable (FR-014). */
  getRuntimeAvailability?(): Promise<RuntimeAvailability>;
  executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse>;
  executeNative?(req: NativeCapabilityRequest): Promise<ProviderResponse>;
  cancel?(taskId: string): Promise<CancelResult>;
}
