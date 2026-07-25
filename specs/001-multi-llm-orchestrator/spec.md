# Feature Specification: Multi-LLM Orchestrator (V1)

**Feature Branch**: `001-multi-llm-orchestrator`

**Created**: 2026-07-24

**Status**: Draft

**Input**: User description: "Multi-LLM Review, Delegation & Native Capability Orchestrator — a provider-agnostic system that lets a primary AI coding agent collaborate with other LLM providers (Claude, Codex, GLM) through portable common capabilities (review, challenge, delegate, consult) and provider-native capabilities, with capability discovery, unified task lifecycle, safe-by-default access control, and secret protection."

## Clarifications

### Session 2026-07-24

- Q: How should tasks and their results be stored in V1? → A: In-memory, session-scoped — tasks/results live only for the host session lifetime; status/result work within a session but do not survive a host restart (no durable store in V1).
- Q: What default per-task execution timeout should apply (overridable)? → A: 5 min for foreground tasks, 30 min for background tasks; both configurable globally and overridable per provider, per native capability, and per task. A timeout marks the task `timed_out` and stops the orchestrator waiting; it MUST NOT imply the provider process was terminated unless termination is explicitly confirmed.
- Q: How many tasks may run concurrently in V1? → A: A configurable bounded concurrency pool, default 4; additional tasks queue deterministically. Providers MAY impose stricter provider-specific limits.
- Q: Is secret-safe structured logging/observability a V1 requirement? → A: Structured, secret-safe logging is required in V1 (lifecycle transitions, provider/capability selection, queue/execution events, durations, retries, timeouts, cancellations, normalized errors). Credentials/auth data/raw secrets/sensitive context MUST NOT be logged by default. Metrics, dashboards, and distributed tracing are deferred.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get an independent cross-provider opinion (Priority: P1)

A developer working through a primary AI coding agent (V1 host: Claude Code) has just implemented a
change and wants a second set of eyes from a *different* AI provider. They invoke a common capability
— `review`, `challenge`, or `consult` — naming the provider explicitly (e.g. `/ai:review --provider
codex`). The orchestrator gathers a focused, redacted slice of context, sends it to the chosen
provider as a read-only request, and returns a normalized advisory result the primary agent can
accept, reject, or verify.

**Why this priority**: This is the core value proposition and the minimum viable product. A single
working common capability against a single external provider already delivers a genuinely useful
"independent peer opinion" workflow, and every other story builds on this path.

**Independent Test**: Configure a provider — the deterministic fake provider for credential-free
validation, or a real provider for end-user value — run `/ai:review --provider <p>` on a change, and
confirm a normalized result is returned, the request was read-only (no workspace modification),
outbound context was redacted of secrets, and — if the chosen provider is the same model as the primary
agent — the result is either a genuinely separate invocation or clearly flagged as not independent.

**Acceptance Scenarios**:

1. **Given** a configured, healthy provider, **When** the user runs `/ai:review --provider codex` on
   a set of changes, **Then** the orchestrator returns a normalized result (summary + findings with
   severity and category) and makes no modification to the workspace.
2. **Given** a `challenge` request, **When** it is executed against a provider, **Then** the result
   focuses on adversarial concerns (assumptions, failure modes, edge cases, alternatives) and remains
   read-only.
3. **Given** a `consult` question, **When** executed, **Then** a focused read-only second opinion is
   returned using only the small provided context, not the whole repository.
4. **Given** outbound context that contains an API key or token, **When** any common capability runs,
   **Then** the secret is redacted before the context leaves the orchestrator.
5. **Given** the primary agent selects its own model as the provider, **When** independent execution
   cannot be guaranteed, **Then** the orchestrator surfaces `INDEPENDENT_EXECUTION_UNAVAILABLE` rather
   than presenting a same-session answer as an independent opinion.
6. **Given** a provider that does not support the requested common capability, **When** it is invoked,
   **Then** the orchestrator returns `PROVIDER_CAPABILITY_UNSUPPORTED` and does not silently emulate it.

---

### User Story 2 - Delegate a task with explicit, controlled access (Priority: P2)

The developer wants another provider to actually *do* work — investigate a failing test, propose a
fix, or (deliberately) edit the workspace. They run `/ai:delegate --provider codex "Investigate why
ObjectiveRouterTest fails"`. Delegation defaults to read-only; any write access (`propose-changes` or
`workspace-write`) must be requested explicitly and is never inferred.

**Why this priority**: Delegation extends the value from "opinions" to "assisted work," but it carries
write risk, so it depends on the safe-by-default guarantees proven in US1 and must land after them.

**Independent Test**: Run `/ai:delegate --provider <p>` without any access flag and confirm the task
runs read-only and proposes rather than applies changes; then run it with an explicit write access
mode and confirm writes only occur under that explicit authorization.

**Acceptance Scenarios**:

1. **Given** a delegate request with no access mode specified, **When** it runs, **Then** it executes
   read-only and produces analysis/proposals without modifying the workspace.
2. **Given** a delegate request with an explicit `workspace-write` access mode, **When** it runs,
   **Then** workspace modification is permitted only within that authorization.
3. **Given** any delegate result, **When** it is returned, **Then** it is advisory: findings/changes
   are not automatically applied or merged by the orchestrator.
4. **Given** a write-capable operation that fails transiently, **When** retry is considered, **Then**
   it is not automatically retried unless the operation is idempotent, and retries are always bounded.

---

### User Story 3 - Discover what providers and capabilities are actually available (Priority: P2)

Before invoking anything, the developer (or the primary agent) wants to know which providers are
enabled and what each can actually do *right now*. They run `/ai:capabilities` (optionally
`--provider codex`) and get a list of each enabled provider's common and native capabilities, marked
by real runtime availability.

**Why this priority**: Discovery makes the system usable and honest, but the common-capability path
(US1) can function with statically configured providers before discovery exists.

**Independent Test**: Run `/ai:capabilities`, disable a provider's transport/auth, run it again, and
confirm the now-unavailable capability is no longer advertised as executable.

**Acceptance Scenarios**:

1. **Given** two enabled providers, **When** `/ai:capabilities` runs, **Then** each provider's common
   and native capabilities are listed separately.
2. **Given** a capability whose runtime requirement (transport, authentication, CLI version, or
   environment) is not met, **When** capabilities are listed, **Then** that capability is not shown as
   available/executable.
3. **Given** `/ai:capabilities --provider codex`, **When** run, **Then** only Codex's capabilities are
   returned, reflecting current availability.

---

### User Story 4 - Invoke a provider-native capability without faking portability (Priority: P3)

The developer needs a capability unique to one provider (e.g. a Codex-native workflow such as
transfer or rescue, subject to discovery). They invoke it through the explicit native namespace:
`/ai:native --provider codex --capability rescue` (an optional ergonomic alias such as
`/ai:codex:rescue` may also exist). Native capabilities are validated before execution, declare their
own access mode, and return results in the common envelope while preserving native-specific data.

**Why this priority**: Native capabilities are a differentiator, but they depend on the registry,
validation, result envelope, and safety layers established by earlier stories, and on a per-provider
capability audit.

**Independent Test**: Invoke a native capability via `/ai:native`; confirm it is validated
(provider exists, enabled, capability advertised, runtime requirements met, access allowed) and that
its result arrives in the common envelope with native payload preserved; invoke an unknown/unavailable
native capability and confirm a transparent error rather than emulation.

**Acceptance Scenarios**:

1. **Given** an enabled provider that advertises a native capability with its runtime requirements
   met, **When** invoked via `/ai:native`, **Then** it executes and returns a common result envelope
   plus a preserved native result payload.
2. **Given** a native capability that is not advertised or whose runtime requirement is missing,
   **When** invoked, **Then** the orchestrator returns `PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED` /
   `PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE` and does not silently substitute a generic prompt.
3. **Given** a native capability invoked with input, **When** the capability declares an input schema,
   **Then** invalid input is rejected with `PROVIDER_NATIVE_INPUT_INVALID`.
4. **Given** a "transfer"-style capability, **When** the integration does not provide real
   context/session transfer semantics, **Then** it is not advertised as transfer (it is exposed under
   an honest name such as context-export, or not exposed).
5. **Given** a native write-capable capability, **When** it is registered, **Then** its access mode is
   declared explicitly and is not inferred from its name.

---

### User Story 5 - Run and manage long-running tasks (Priority: P3)

Some requests take a while. The developer runs a capability in the background (e.g. `/ai:review
--provider codex --background`) and later checks `/ai:status <taskId>`, retrieves `/ai:result
<taskId>`, or issues `/ai:cancel <taskId>`. Task states and cancellation outcomes are always reported
truthfully.

**Why this priority**: Lifecycle management is a usability and scale improvement layered on top of the
working foreground capabilities; foreground execution is sufficient for the MVP.

**Independent Test**: Start a background task, poll status through its lifecycle, retrieve its result,
and attempt cancellation — confirming each reported state matches actual execution and that
cancellation on an unsupported provider returns `CANCELLATION_NOT_SUPPORTED` rather than a false
success.

**Acceptance Scenarios**:

1. **Given** a capability that supports background execution, **When** run with `--background`,
   **Then** a task id is returned and the task proceeds through the shared lifecycle (created →
   validated → queued → running → completed/failed/timed_out/cancelled).
2. **Given** a running task, **When** `/ai:status` and `/ai:result` are queried, **Then** they report
   the true state and, on completion, the normalized result (with native metadata preserved where
   applicable).
3. **Given** a cancellation request to a provider that supports cancellation, **When** issued, **Then**
   the reported outcome distinguishes "orchestrator stopped waiting" from "provider accepted
   cancellation" from "process terminated," and never claims cancellation that did not occur.
4. **Given** a task that exceeds its time budget, **When** the budget elapses, **Then** it is reported
   as `TASK_TIMED_OUT`.

---

### Edge Cases

- A requested provider is not found, disabled, unhealthy, or has failed authentication → distinct
  errors (`PROVIDER_NOT_FOUND`, `PROVIDER_DISABLED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_AUTH_FAILED`).
- Outbound context exceeds provider limits → `CONTEXT_TOO_LARGE`, with no partial silent truncation of
  secrets past the redaction boundary.
- A native capability's runtime controls serialization such that redaction cannot be guaranteed → the
  boundary is documented and the capability requires deliberate opt-in.
- The same model is used as both primary agent and provider → tracked as distinct identities; not
  presented as independent unless it genuinely is.
- Two capabilities overlap (e.g. generic `delegate` vs a richer native `rescue`) → both may coexist;
  they are not collapsed unless truly equivalent.
- A provider reports richer native status than the shared lifecycle → native status is preserved
  separately rather than destructively normalized.
- Core execution with no provider credentials present → common and native paths still exercisable via
  the deterministic fake provider.
- Host session ends or restarts while tasks are tracked → in-memory task state is lost by design in V1;
  a subsequent `status`/`result` for a prior-session task returns `TASK_NOT_FOUND`.
- More tasks submitted than the concurrency limit → excess tasks queue deterministically rather than
  being rejected, starting as slots free up.

## Requirements *(mandatory)*

### Functional Requirements

**Capability model & classification**

- **FR-001**: System MUST expose two first-class capability layers — Common and Provider-Native — and
  keep their invocation paths separate.
- **FR-002**: System MUST classify a capability as common only when at least two providers expose
  sufficiently equivalent semantics, a provider-independent contract can represent it without losing
  important behavior, and the mapping hides no critical provider-specific semantics; otherwise it MUST
  be native.
- **FR-003**: System MUST NOT expose a single-provider capability in the global/common command
  namespace (no faked portability), and MUST NOT silently emulate a native capability with a generic
  prompt unless emulation is explicitly requested.

**Common capabilities**

- **FR-004**: System MUST provide common capabilities `review`, `challenge`, `delegate`, and `consult`,
  each invokable with explicit provider selection (e.g. `--provider <id>`).
- **FR-005**: `review`, `challenge`, and `consult` MUST be read-only.
- **FR-006**: `delegate` MUST default to read-only; write access (`propose-changes`, `workspace-write`)
  MUST be explicitly requested and MUST NOT be inferred.
- **FR-007**: System MUST build focused common context (e.g. objective, diff, changed files, relevant
  tests, specs) and MUST NOT automatically transmit the entire repository.

**Native capabilities**

- **FR-008**: System MUST provide a generic native invocation mechanism (`/ai:native --provider <id>
  --capability <id>`) as the canonical path; ergonomic provider-specific aliases MAY be offered as
  convenience only.
- **FR-009**: Each native capability MUST declare metadata including id, description, access mode,
  background support, cancellation support, result type, applicable runtime requirements, and stability
  (stable/experimental/deprecated).
- **FR-010**: Before executing a native capability, System MUST validate in order: provider exists →
  provider enabled → capability advertised → runtime requirements met → access allowed; failing any
  check MUST return the corresponding native error and MUST NOT execute.
- **FR-011**: System MUST validate native capability input against its declared schema where one is
  provided, rejecting invalid input with `PROVIDER_NATIVE_INPUT_INVALID`.
- **FR-012**: A context/session "transfer" MUST NOT be advertised unless real transfer semantics exist;
  prompt/context copying MUST be labeled honestly.

**Discovery**

- **FR-013**: System MUST provide capability discovery (`/ai:capabilities`, optionally scoped to a
  single provider) listing each enabled provider's common and native capabilities.
- **FR-014**: Discovery MUST reflect actual runtime availability; a capability unavailable due to
  missing transport, authentication, version, or environment MUST NOT be advertised as executable.

**Providers, hosts & extensibility**

- **FR-015**: System MUST support Claude, Codex, and GLM as providers in V1 through one shared base
  provider contract, and MUST allow providers to expose different native capability sets.
- **FR-016**: Core common logic MUST NOT branch on provider identity; provider-specific behavior MUST
  live inside provider extensions/adapters.
- **FR-017**: Adding a new provider MUST NOT require changes to the common capability engine or a core
  redesign.
- **FR-018**: System MUST keep host adapters separate from provider adapters, MUST NOT make the core
  dependent on any specific host, and MUST NOT assume any specific primary agent; Claude Code is the
  V1 host adapter.
- **FR-019**: System MUST support using the same model as both primary agent and an external provider,
  tracking host, primary agent, provider, and execution identity distinctly, and MUST surface
  `INDEPENDENT_EXECUTION_UNAVAILABLE` when independence cannot be guaranteed.

**Tasks, results & lifecycle**

- **FR-020**: System MUST use separate task models for common tasks (portable fields) and native tasks
  (capability-specific input), and MUST NOT accumulate provider-specific fields on the common task.
- **FR-021**: System MUST return results in a common envelope (task id, provider, capability type,
  capability id, status, optional summary/findings, optional native result, metadata) and MUST
  preserve provider-native result richness alongside the normalized fields.
- **FR-022**: Findings MUST use the shared severity set (critical/high/medium/low/info) and category
  set (correctness, security, architecture, design, maintainability, performance, testing, regression,
  configuration, unknown); provider-native review metadata MAY be preserved separately.
- **FR-023**: Common and native capabilities MUST support foreground and, where the provider supports
  it, background execution; background support MUST NOT be emulated in a way that breaks provider
  semantics.
- **FR-024**: System MUST support `status`, `result`, and `cancel` operations over both common and
  native tasks (where supported) using a shared lifecycle (created → validated → queued → running →
  completed/failed/timed_out/cancelled), preserving richer native status separately.
- **FR-025**: Cancellation reporting MUST distinguish orchestration-stopped-waiting, cancellation
  requested, provider accepted, and process terminated; unsupported cancellation MUST return
  `CANCELLATION_NOT_SUPPORTED` and MUST NOT be reported as a false success.

**Safety, security & reliability**

- **FR-026**: System MUST redact secrets (API keys, passwords, tokens, private keys, credentials,
  sensitive environment variables, credential-bearing connection strings) from outbound context before
  it leaves the orchestrator; where a native runtime controls serialization and redaction cannot be
  guaranteed, the boundary MUST be documented and require deliberate opt-in.
- **FR-027**: Every native capability MUST declare its access behavior explicitly; write safety MUST
  NOT be inferred from a capability's name.
- **FR-028**: All external provider output MUST be treated as advisory; System MUST NOT automatically
  apply findings, merge code, or treat multi-provider agreement as truth.
- **FR-029**: System MUST NOT retry indefinitely; authentication failures, invalid capabilities,
  invalid native input, and missing runtime requirements MUST NOT be retried; transient failures MAY be
  retried within a bounded limit; write-capable operations MUST NOT auto-retry unless idempotent.
- **FR-030**: System MUST provide a documented error model covering the common and native error codes
  (e.g. `PROVIDER_NOT_FOUND`, `PROVIDER_DISABLED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_AUTH_FAILED`,
  `PROVIDER_CAPABILITY_UNSUPPORTED`, `PROVIDER_EXECUTION_FAILED`, `INVALID_CONFIGURATION`,
  `INVALID_TASK`, `CONTEXT_TOO_LARGE`, `TASK_NOT_FOUND`, `TASK_FAILED`, `TASK_TIMED_OUT`,
  `TASK_CANCELLED`, `CANCELLATION_NOT_SUPPORTED`, `HOST_INTEGRATION_ERROR`, and the
  `PROVIDER_NATIVE_CAPABILITY_*` / `PROVIDER_NATIVE_INPUT_INVALID` /
  `PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING` family).

**Configuration & verifiability**

- **FR-031**: System MUST allow configuration of enabled providers, per-capability defaults (e.g.
  default review provider), and independent enable/disable of individual native capabilities, without
  hardcoding secrets (using environment variables or provider-native authentication).
- **FR-032**: System MUST be verifiable without live provider credentials: a fake provider exercising
  both the common and native paths MUST exist and be sufficient for core verification; the core test
  suite MUST NOT require live LLM access, and live-provider tests MUST be separate and opt-in.
- **FR-033**: Every provider MUST satisfy a shared provider contract, and every implemented native
  capability MUST satisfy a shared native-capability contract (including "fails transparently when
  unavailable" and "does not leak secrets").
- **FR-034**: The V1 native capability catalogue MUST be derived from a per-provider capability audit
  of actual runtime behavior (Claude, Codex, GLM, and the Claude Code host); capabilities MUST NOT be
  invented to create artificial symmetry, and Codex `transfer` and `rescue` MUST be explicitly
  evaluated for inclusion.

**Operational behavior (V1)**

- **FR-035**: System MUST maintain tasks and their results in memory for the duration of the host
  session; `status` and `result` MUST be retrievable while the session is active. V1 MUST NOT provide
  a durable store, so tasks and results are not required to survive a host restart.
- **FR-036**: System MUST apply default per-task execution timeouts of 5 minutes (foreground) and 30
  minutes (background), each configurable globally and overridable per provider, per native
  capability, and per task. On timeout the task MUST be marked `TASK_TIMED_OUT` and the orchestrator
  MUST stop waiting, without claiming the provider process was terminated unless termination is
  explicitly confirmed.
- **FR-037**: System MUST enforce a configurable bounded task-concurrency pool (default 4); tasks
  beyond the limit MUST queue deterministically. Providers MAY declare stricter provider-specific
  concurrency limits that the orchestrator MUST respect.
- **FR-038**: System MUST emit structured, secret-safe logs covering task lifecycle transitions,
  provider/capability selection, queue and execution events, durations, retries, timeouts,
  cancellations, and normalized errors. Credentials, authorization data, raw secrets, and sensitive
  context MUST NOT be logged by default. Metrics, dashboards, and distributed tracing are out of scope
  for V1 and MUST be addable later without changing the core task/provider contracts.

### Key Entities *(include if feature involves data)*

- **Provider**: An external AI/model/agent integration available to execute tasks. Attributes:
  identity, enabled state, health, common capabilities, native capabilities, transport/runtime
  metadata, execution constraints, cancellation support, context constraints.
- **Capability**: A unit of work a provider can perform. Two kinds — Common (portable, shared contract)
  and Native (provider-specific descriptor with access mode, background/cancellation support, runtime
  requirements, stability).
- **Task**: A requested execution. Two kinds — Common Task (type, provider, objective, context,
  execution mode, access mode) and Native Task (provider, capability id, capability-specific input,
  execution mode) — sharing one lifecycle and status set. Held in memory for the host session (no
  durable store in V1), subject to a bounded concurrency pool and per-task timeout budgets.
- **Result Envelope**: The normalized output (task id, provider, capability type/id, status, optional
  summary/findings, optional preserved native result, metadata).
- **Finding**: A single reported item with a shared severity and category, optionally carrying
  preserved provider-native metadata.
- **Host / Primary Agent**: The invoking environment and the controlling agent, tracked separately from
  Provider and from each other.
- **Configuration**: Enabled providers, capability defaults, per-native-capability enablement, and
  credential references (never inline secrets).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer can obtain an independent review, challenge, or consultation from a chosen
  external provider in a single command and receive a normalized result, without any manual context
  assembly.
- **SC-002**: 100% of common read-only capabilities (`review`, `challenge`, `consult`) complete without
  modifying the workspace, and delegated write access occurs only when explicitly authorized (0
  unauthorized writes across the test suite).
- **SC-003**: 0 secrets from the defined categories appear in outbound context across the redaction
  test suite.
- **SC-004**: 0 capabilities are advertised as available when their runtime requirements are unmet
  (no false-positive advertisements across availability tests).
- **SC-005**: 0 cancellations are reported as successful when the underlying operation was not actually
  cancelled; timeouts and cancellations map to their distinct reported states in 100% of lifecycle
  tests.
- **SC-006**: A new provider (with its own common and native capabilities) can be added by touching
  only its provider module and registration, with 0 edits to the common capability engine — verified
  by adding the fake provider.
- **SC-007**: The core test suite passes with no live LLM credentials configured, and both the common
  and native execution paths are exercised by the fake provider.
- **SC-008**: 100% of implemented providers pass the shared provider contract, and 100% of implemented
  native capabilities pass the shared native-capability contract.
- **SC-009**: Every external provider output is surfaced as advisory (accept/reject/verify), with 0
  instances of the orchestrator auto-applying or auto-merging results.
- **SC-010**: When more tasks are submitted than the configured concurrency limit, the excess queue
  and start deterministically as slots free, with 0 breaches of the configured limit across the
  concurrency test suite.
- **SC-011**: Foreground and background tasks are marked `TASK_TIMED_OUT` at their configured budgets
  (default 5 min / 30 min) in 100% of timeout tests, with 0 false claims that the provider process was
  terminated.
- **SC-012**: 0 credentials, authorization values, raw secrets, or sensitive context strings appear in
  emitted logs across the logging test suite, while task lifecycle transitions and normalized errors
  are present in structured form.

## Assumptions

- **V1 providers are Claude, Codex, and GLM**; Kimi, Gemini, DeepSeek, additional host adapters (Codex,
  Gemini), AI-based provider selection, multi-provider voting/consensus, automatic merge, recursive
  delegation, benchmarking, cost optimization, and dynamic provider switching are explicitly out of
  scope for V1.
- **The exact set of native capabilities that ship in V1 depends on a mandatory discovery/audit** of
  each provider's actual runtime; the spec requires the audit and the evaluation of Codex
  transfer/rescue, but does not pre-commit to shipping any specific native capability that discovery
  finds unsupported.
- **Claude Code is the first and only host adapter in V1**, implemented against actual Claude Code
  extension mechanisms; command surfaces shown here (`/ai:*`) are the intended user-facing interface and
  will be adapted to what the host genuinely supports (no invented runtime command registration).
- **The primary users are the primary AI coding agent and the developer operating it**; both are
  assumed to be able to select providers explicitly and to evaluate advisory results.
- **Provider authentication is supplied via environment variables or provider-native mechanisms**, not
  stored inline in configuration.
- **Redaction is applied at the orchestrator boundary**; for native capabilities whose runtime controls
  serialization, redaction guarantees are documented per capability and gated behind opt-in.
- **Task state is in-memory and session-scoped in V1** (no durable persistence); default timeouts are 5
  min foreground / 30 min background (configurable and overridable); concurrency is a bounded pool with
  default 4; and structured secret-safe logging is required while metrics/dashboards/tracing are
  deferred.
