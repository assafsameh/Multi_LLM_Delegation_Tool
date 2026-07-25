# Contract: Error Model

All failures surface as an `OrchestratorError { code, message, retriable, details? }` (FR-030).

## Common error codes

| Code | Retriable | When |
|------|-----------|------|
| `PROVIDER_NOT_FOUND` | no | Unknown provider id |
| `PROVIDER_DISABLED` | no | Provider disabled in config |
| `PROVIDER_UNAVAILABLE` | bounded | Health check fails (transport/runtime down) |
| `PROVIDER_AUTH_FAILED` | no | Authentication failed |
| `PROVIDER_CAPABILITY_UNSUPPORTED` | no | Common capability not supported by provider |
| `PROVIDER_EXECUTION_FAILED` | bounded | Execution error (non-auth, non-input) |
| `INVALID_CONFIGURATION` | no | Config fails schema validation |
| `INVALID_TASK` | no | Malformed task request |
| `CONTEXT_TOO_LARGE` | no | Outbound context exceeds provider limit |
| `TASK_NOT_FOUND` | no | Unknown/expired (prior-session) task id |
| `TASK_FAILED` | no | Task ended in failure |
| `TASK_TIMED_OUT` | no | Exceeded timeout budget (FR-036) |
| `TASK_CANCELLED` | no | Task cancelled (provider accepted / process terminated) |
| `CANCELLATION_NOT_SUPPORTED` | no | Provider has no cancellation support (FR-025) |
| `HOST_INTEGRATION_ERROR` | no | Host adapter failure |

## Native-specific error codes

| Code | Retriable | When |
|------|-----------|------|
| `PROVIDER_NATIVE_CAPABILITY_NOT_FOUND` | no | Capability id unknown for provider |
| `PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED` | no | Capability not offered by provider |
| `PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE` | bounded | Advertised but runtime not currently available |
| `PROVIDER_NATIVE_INPUT_INVALID` | no | Input fails descriptor `inputSchema` |
| `PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING` | no | Declared runtime requirement not met |

## Retry policy (FR-029)

- No infinite retries. `retriable: no` codes MUST NOT be retried.
- Auth failures, invalid capability, invalid native input, missing runtime requirement → no retry.
- Transient (`PROVIDER_UNAVAILABLE`, `PROVIDER_EXECUTION_FAILED`, `*_UNAVAILABLE`) → bounded retry
  (default max attempts small, e.g. 2) with backoff.
- Write-capable operations (`propose-changes`/`workspace-write` or write-mode native) → auto-retry
  **disabled** unless the operation is declared idempotent.
