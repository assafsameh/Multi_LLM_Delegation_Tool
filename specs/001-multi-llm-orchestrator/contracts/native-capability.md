# Contract: Native Capability Descriptor, Request & Validation

Native capabilities are provider-specific and invoked only via the explicit namespace
(`/ai:native --provider <id> --capability <id>`). No native capability may occupy the global/common
namespace (FR-003/008).

```ts
interface NativeCapabilityDescriptor {
  id: string;                              // unique within provider
  description: string;
  inputSchema?: JSONSchema;
  accessMode: AccessMode;                  // explicit; never name-inferred (FR-027)
  supportsBackground: boolean;
  supportsCancellation: boolean;
  resultType: string;
  stability: 'stable' | 'experimental' | 'deprecated';
  runtimeRequirements?: {
    requiresSession?: boolean;
    requiresGitRepository?: boolean;
    requiresHostContext?: boolean;
    requiresWorkspace?: boolean;
    requiresSpecificCliVersion?: string;
    requiresAuthentication?: boolean;
  };
  redactionGuaranteed: boolean;            // false ⇒ opt-in required (FR-026)
}

interface NativeCapabilityRequest {
  taskId: string;
  providerId: string;
  capabilityId: string;
  input: unknown;                          // validated against inputSchema
  executionMode: 'foreground' | 'background';
  timeoutMs: number;
}
```

## Validation pipeline (ordered — FR-010)

```
Native Request
  → Provider exists?           else PROVIDER_NOT_FOUND
  → Provider enabled?          else PROVIDER_DISABLED
  → Capability advertised?     else PROVIDER_NATIVE_CAPABILITY_NOT_FOUND / _UNSUPPORTED
  → Runtime requirements met?  else PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING / _UNAVAILABLE
  → Input valid (schema)?      else PROVIDER_NATIVE_INPUT_INVALID
  → Access allowed?            else (policy error)
  → Execute
```

MUST NOT silently emulate an unavailable native capability with a generic prompt (FR-003).

## NativeCapabilityContract test suite (run against every native capability)

- ✓ unique id within provider · ✓ has description
- ✓ declares access mode · ✓ declares background support · ✓ declares cancellation support
- ✓ validates input against schema
- ✓ validates runtime requirements before execution
- ✓ returns the common result envelope
- ✓ preserves provider-native result data (`nativeResult`)
- ✓ fails transparently when unavailable (no emulation, correct error code)

## Honesty rules (Constitution III)

- A capability may only be named/advertised as `transfer` if it performs real context/session transfer;
  otherwise expose `context-export` or omit it (FR-012).
- Generic `delegate` and a richer native `rescue` MAY coexist and MUST NOT be collapsed unless truly
  equivalent (spec US4 / edge cases).
- V1 native capabilities are `source: 'audit'` — derived from the runtime provider audit, never
  invented (FR-034).
