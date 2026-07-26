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

## Resume error codes (Safe Mid-Workflow Resume V1)

| Code | Retriable | When |
|------|-----------|------|
| `WORKFLOW_NOT_INTERRUPTED` | no | Resume called on a run that is not `interrupted` |
| `WORKFLOW_NOT_RESUMABLE` | no | Assessment concluded `not-resumable` |
| `WORKFLOW_REQUIRES_REVIEW` | no | Assessment concluded `requires-review` (e.g. unknown write outcome) |
| `WORKFLOW_DEFINITION_CHANGED` | no | Definition fingerprint mismatch — use retry instead |
| `WORKFLOW_STATE_INCONSISTENT` | no | Persisted step order does not match the definition |
| `WORKFLOW_ALREADY_ACTIVE` | no | Another lease holder is actively resuming the same run |
| `WORKFLOW_LEASE_CONFLICT` | no | Lease conflict (reserved) |
| `WORKFLOW_LEASE_EXPIRED` | no | Lease expired before completion (reserved) |
| `WORKSPACE_CHANGED` | no | Workspace fingerprint mismatch (reserved) |
| `WRITE_OUTCOME_UNKNOWN` | no | Interrupted write step has an unknown outcome — resolve before resuming |
| `RESUME_AUTHORIZATION_REQUIRED` | no | A remaining write step needs explicit `--access workspace-write` |
| `PROVIDER_SESSION_RESUME_UNSAFE` | no | Provider session cannot be safely reused (reserved) |

## Retry policy (FR-029)

- No infinite retries. `retriable: no` codes MUST NOT be retried.
- Auth failures, invalid capability, invalid native input, missing runtime requirement → no retry.
- Transient (`PROVIDER_UNAVAILABLE`, `PROVIDER_EXECUTION_FAILED`, `*_UNAVAILABLE`) → bounded retry
  (default max attempts small, e.g. 2) with backoff.
- Write-capable operations (`propose-changes`/`workspace-write` or write-mode native) → auto-retry
  **disabled** unless the operation is declared idempotent.
