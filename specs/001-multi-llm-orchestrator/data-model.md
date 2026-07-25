# Phase 1 Data Model: Multi-LLM Orchestrator (V1)

Conceptual data model derived from the spec's Key Entities and requirements. Types are illustrative
(TypeScript-flavored); authoritative field-level contracts live in `contracts/`.

## Enumerations

- **CapabilityType**: `common` | `native`
- **CommonCapabilityId**: `review` | `challenge` | `delegate` | `consult`
- **AccessMode**: `read-only` | `propose-changes` | `workspace-write`
- **ExecutionMode**: `foreground` | `background`
- **TaskStatus**: `created` | `validated` | `queued` | `running` | `completed` | `failed` |
  `timed_out` | `cancelled`
- **Stability**: `stable` | `experimental` | `deprecated`
- **Severity**: `critical` | `high` | `medium` | `low` | `info`
- **FindingCategory**: `correctness` | `security` | `architecture` | `design` | `maintainability` |
  `performance` | `testing` | `regression` | `configuration` | `unknown`

## Entities

### Provider
Represents an external AI/model/agent integration.
- `id: string` (unique, e.g. `codex`) — **identity, unique across registry**
- `enabled: boolean`
- `transport: 'cli' | 'http' | 'sdk' | 'runtime'`
- `capabilities: ProviderCapabilities`
- Behavior: `getCapabilities()`, `healthCheck() → ProviderHealth`, `executeCommon()`,
  `executeNative?()`, `cancel?()`
- **Rules**: `id` unique (FR-015); registering a provider adds no core edits (FR-017); adapter never
  imported by `core/` (Constitution II).

### ProviderHealth
- `providerId: string`
- `available: boolean`
- `reason?: string` (e.g. auth/version/transport failure) → maps to `PROVIDER_UNAVAILABLE` /
  `PROVIDER_AUTH_FAILED`

### ProviderCapabilities
- `common: CommonCapabilityId[]`
- `native: NativeCapabilityDescriptor[]`
- **Rule**: only advertised when runtime requirements are met (FR-014); discovery filters unavailable
  entries.

### NativeCapabilityDescriptor
- `id: string` (unique within provider)
- `description: string`
- `inputSchema?: JSONSchema` (zod-backed)
- `accessMode: AccessMode` (**declared explicitly**, never name-inferred — FR-027)
- `supportsBackground: boolean`
- `supportsCancellation: boolean`
- `resultType: string`
- `stability: Stability`
- `runtimeRequirements?: { requiresSession?, requiresGitRepository?, requiresHostContext?,
  requiresWorkspace?, requiresSpecificCliVersion?, requiresAuthentication? }`
- `redactionGuaranteed: boolean` (false ⇒ opt-in required — FR-026)
- `source: 'audit'` (V1 native capabilities originate from the provider audit — FR-034)

### CommonTask
Portable task; **no provider-specific fields** (FR-020).
- `id: string`
- `type: CommonCapabilityId`
- `providerId: string`
- `objective: string`
- `context: TaskContext`
- `executionMode: ExecutionMode`
- `accessMode: AccessMode` (defaults read-only; write is explicit — FR-005/006)
- `timeoutMs: number` (resolved from config/overrides — FR-036)

### NativeTask
- `id: string`
- `providerId: string`
- `capabilityId: string`
- `input: unknown` (validated against descriptor `inputSchema` — FR-011)
- `executionMode: ExecutionMode`
- `timeoutMs: number`

### TaskRecord (in-memory, session-scoped — FR-035)
- `task: CommonTask | NativeTask`
- `status: TaskStatus`
- `createdAt`, `startedAt?`, `endedAt?`
- `result?: OrchestratorResult`
- `error?: OrchestratorError`
- `execution: ExecutionIdentity`
- **State transitions**: `created → validated → queued → running → (completed | failed | timed_out |
  cancelled)`. `queued` waits for a concurrency slot (default pool 4 — FR-037). Records do not survive
  a host restart; lookups for prior-session ids return `TASK_NOT_FOUND`.

### ExecutionIdentity (Constitution III / FR-019)
- `host: string`, `primaryAgent: string`, `provider: string`, `executionToken: string`
- `independent: boolean` — false ⇒ `INDEPENDENT_EXECUTION_UNAVAILABLE` for independence-asserting
  capabilities.

### TaskContext (built by ContextBuilder; redacted before send)
- `objective: string`
- `diff?`, `changedFiles?: string[]`, `relevantTests?`, `specs?`, `architectureDocs?`,
  `testFailures?`, `priorFindings?`
- **Rule**: focused subset, never the whole repository (FR-007); passes `ContextRedactor` (FR-026).

### OrchestratorResult (common envelope — FR-021)
- `taskId, provider, capabilityType, capabilityId, status`
- `summary?: string`
- `findings?: Finding[]` (common capabilities)
- `nativeResult?: unknown` (**preserved** provider payload — FR-021)
- `metadata?: { execution: ExecutionIdentity, durationMs, providerStatus?, retries?, advisory: true }`

### Finding (FR-022)
- `severity: Severity`, `category: FindingCategory`, `message: string`
- `location?: string`, `nativeMetadata?: unknown` (preserved separately)

### OrchestratorError
- `code: ErrorCode` (see `contracts/error-model.md`)
- `message: string`, `retriable: boolean`, `details?: unknown`

### OrchestratorConfig (FR-031)
- `providers: Record<id, { enabled: boolean }>`
- `defaults: { review?, challenge?, delegate?, consult?: providerId }`
- `nativeCapabilities: Record<providerId, Record<capabilityId, { enabled: boolean }>>`
- `timeouts: { foregroundMs, backgroundMs }` (+ per-provider/capability overrides)
- `concurrency: { maxConcurrent: number }` (default 4)
- **Rule**: no inline secrets; credentials via env/native auth. Invalid ⇒ `INVALID_CONFIGURATION`.

## Relationships

- `ProviderRegistry` 1—* `Provider`; each `Provider` 1—1 `ProviderCapabilities` (common ids + native
  descriptors).
- `TaskManager` 1—* `TaskRecord`; each record wraps exactly one `CommonTask` **or** `NativeTask`.
- `CommonTask.providerId` / `NativeTask.providerId` → `Provider.id` (must resolve & be enabled).
- `NativeTask.capabilityId` → one `NativeCapabilityDescriptor.id` on that provider.
- Every completed `TaskRecord` → one `OrchestratorResult`; native results preserve `nativeResult`.
