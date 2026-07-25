# Contract: Common Capability Request/Response

Common capabilities (`review`, `challenge`, `delegate`, `consult`) share one portable contract. The
common engine MUST NOT branch on provider identity (Constitution II / FR-016).

```ts
interface CommonCapabilityRequest {
  taskId: string;
  type: 'review' | 'challenge' | 'delegate' | 'consult';
  providerId: string;
  objective: string;
  context: TaskContext;                     // already redacted
  executionMode: 'foreground' | 'background';
  accessMode: 'read-only' | 'propose-changes' | 'workspace-write';
  timeoutMs: number;
}

interface ProviderResponse {
  summary?: string;
  findings?: Finding[];
  nativeResult?: unknown;                   // usually absent for common capabilities
  providerStatus?: unknown;                 // preserved, not destructively normalized
}
```

## Per-capability rules

| Capability | Default access | Read-only? | Notes |
|------------|----------------|-----------|-------|
| `review`   | read-only | MUST | correctness/regression/security/testing/maintainability/architecture focus |
| `challenge`| read-only | MUST | adversarial: assumptions, failure modes, edge cases, alternatives |
| `consult`  | read-only | MUST | small focused context, foreground by default |
| `delegate` | read-only (default) | default yes | write requires explicit `propose-changes`/`workspace-write` (FR-006) |

## Behavioral contract

- Read-only capabilities MUST NOT modify the workspace (FR-005) — enforced before dispatch.
- `delegate` write access MUST be explicit and MUST NOT be inferred (FR-006).
- Requested provider must exist and be enabled, else `PROVIDER_NOT_FOUND` / `PROVIDER_DISABLED`.
- Unsupported common capability on a provider → `PROVIDER_CAPABILITY_UNSUPPORTED`; MUST NOT silently
  emulate (FR-003).
- Independence-asserting capabilities (`review`/`challenge`/`consult`) with unverifiable independence →
  `INDEPENDENT_EXECUTION_UNAVAILABLE` (FR-019).
- Context is focused (never whole repo — FR-007) and passes redaction (FR-026).
- Result surfaced as advisory; orchestrator never auto-applies (FR-028).
