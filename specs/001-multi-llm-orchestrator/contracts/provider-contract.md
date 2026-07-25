# Contract: LlmProvider Base Contract

Every provider (including `FakeProvider`) implements this minimal contract. Native execution and
cancellation are optional; the base contract MUST NOT force every provider to implement every native
feature (Constitution I/II).

```ts
interface LlmProvider {
  readonly id: string;

  getCapabilities(): ProviderCapabilities;        // runtime-aware; only available entries
  healthCheck(): Promise<ProviderHealth>;

  executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse>;
  executeNative?(req: NativeCapabilityRequest): Promise<ProviderResponse>;
  cancel?(taskId: string): Promise<CancelResult>;
}
```

## ProviderContract test suite (run against every provider)

A provider MUST pass all of:

- ✓ exposes a non-empty, unique `id`
- ✓ `healthCheck()` returns a `ProviderHealth` (available + reason)
- ✓ declares its common capabilities
- ✓ declares its native capabilities (descriptors with required metadata)
- ✓ rejects an unsupported **common** capability → `PROVIDER_CAPABILITY_UNSUPPORTED`
- ✓ rejects an unknown **native** capability → `PROVIDER_NATIVE_CAPABILITY_NOT_FOUND`
- ✓ executes a supported common capability → normalized `OrchestratorResult`
- ✓ validates native input against declared schema → `PROVIDER_NATIVE_INPUT_INVALID` on bad input
- ✓ normalizes common results (findings use shared severity/category)
- ✓ preserves native result payload (`nativeResult` retained)
- ✓ reports cancellation support accurately (no false cancellation; `CANCELLATION_NOT_SUPPORTED` when
  `cancel` absent)
- ✓ does not leak secrets in outbound context or logs

## Cancellation result contract (Constitution III / FR-025)

```ts
type CancelResult =
  | { outcome: 'waiting-stopped' }        // orchestrator stopped waiting only
  | { outcome: 'requested' }              // provider received the request
  | { outcome: 'accepted' }               // provider accepted cancellation
  | { outcome: 'process-terminated' }     // underlying process confirmed terminated
  | { outcome: 'unsupported' };           // → CANCELLATION_NOT_SUPPORTED
```

These outcomes MUST NOT be conflated; a task is only reported `cancelled` on `accepted` or
`process-terminated`.
