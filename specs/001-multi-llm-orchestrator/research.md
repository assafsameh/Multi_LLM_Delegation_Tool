# Phase 0 Research: Multi-LLM Orchestrator (V1)

This document resolves the open technical decisions for the plan. Provider **capability** specifics
(which native capabilities exist, exact runtime flags) are intentionally NOT frozen here — the
constitution mandates a runtime provider audit as delivery Phase 1 (FR-034). Research below fixes
**architecture and transport-level** decisions and marks capability specifics as audit-gated.

---

## R1. Language & runtime

- **Decision**: TypeScript 5.x on Node.js 20 LTS, ESM modules.
- **Rationale**: Provider integrations are CLI/HTTP-oriented (subprocess + fetch), where Node excels;
  the reference Codex Claude Code plugin ecosystem is JS/TS; strong structural typing directly encodes
  the provider/capability/task contracts the constitution requires; `vitest` gives fast credential-free
  unit/contract tests.
- **Alternatives**: Python (weaker for the Claude Code plugin/host surface); Go (more ceremony for
  rapid contract iteration, smaller Claude Code integration precedent).

## R2. Host integration mechanism (Claude Code adapter)

- **Decision**: Implement the host adapter as **Claude Code slash commands** under an `/ai:*` namespace
  that invoke the orchestrator **CLI** (`ai-orch <command> --json`), returning JSON the command
  renders. Provide an **optional MCP server** exposing the same operations as tools for programmatic
  use. The CLI is the single canonical entry point; slash commands and MCP are thin host surfaces.
- **Rationale**: Honors Constitution II (host adapter is a thin surface over a host-independent core)
  and the spec's "no invented runtime command registration" — slash commands and MCP are the two
  documented, supported Claude Code extension mechanisms. Routing everything through one CLI keeps a
  single tested code path and makes future host adapters (Codex/Gemini) trivial.
- **Open (audit-gated)**: exact colon-namespacing (`/ai:codex:transfer`) vs flat command files is a
  host-mechanism detail confirmed during the Claude Code host audit; the generic `/ai:native` path is
  canonical and always available regardless.
- **Alternatives**: MCP-only (loses ergonomic slash UX); pure markdown prompt commands with no core
  (violates determinism and independence).

## R3. Transport strategy per V1 provider

- **Decision**: A small **Transport** abstraction with two implementations in V1 — `CliTransport`
  (subprocess via `execa`) and `HttpTransport` (via `fetch`). Providers own their transport choice:
  - **Codex** → `CliTransport` (Codex CLI/runtime), matching the reference ecosystem and enabling
    native session/thread semantics.
  - **GLM** → `HttpTransport` (GLM HTTP API).
  - **Claude** → provider-appropriate invocation confirmed by audit (CLI or HTTP); modeled as its own
    provider, never the privileged core.
- **Rationale**: Constitution/​spec forbid assuming every provider is an HTTP API. Keeping transport
  separate from capability logic lets providers differ without touching core.
- **Alternatives**: One HTTP-only transport (rejected — cannot express Codex CLI/session semantics).

## R4. In-memory task manager, concurrency & timeouts

- **Decision**: Single in-process `TaskManager` holding a `Map<taskId, TaskRecord>` for the session.
  A **bounded worker pool** (default 4, configurable — FR-037) pulls from a FIFO queue; excess tasks
  wait in `queued`. Each task carries a timeout budget (5 min fg / 30 min bg defaults, overridable per
  provider/capability/task — FR-036) enforced via `AbortController` + timer. Timeout sets
  `TASK_TIMED_OUT` and stops waiting **without** asserting provider-process termination unless the
  transport confirms it.
- **Rationale**: Directly implements the clarified operational decisions; deterministic queueing is
  unit-testable with fake timers; improves on the reference plugin which lacks a global concurrency cap.
- **Alternatives**: Unbounded (resource/rate-limit risk); external queue/durable store (rejected for V1
  scope — FR-035 says session-scoped in-memory).

## R5. Secret redaction

- **Decision**: A `ContextRedactor` runs on every outbound common context and on native context that the
  orchestrator serializes. Detection combines (a) high-signal regexes (API keys, bearer/JWT tokens,
  private-key PEM blocks, common `KEY|TOKEN|SECRET|PASSWORD` env names, credential-bearing URLs) and
  (b) entropy heuristics for long opaque strings. Matches are replaced with typed placeholders
  (`«redacted:api_key»`). The **same** redaction serializer is registered on the `pino` logger so logs
  cannot leak secrets (FR-026, FR-038).
- **Rationale**: One redaction implementation on both the provider send-path and the log-path gives a
  single audited choke point; regex+entropy is the standard pragmatic approach.
- **Native boundary**: Where a native runtime controls its own serialization (e.g. a real session
  transfer), redaction cannot be guaranteed; those capabilities declare `redactionGuaranteed: false`
  and require explicit opt-in (spec edge case + FR-026).
- **Alternatives**: Allow-list only (too brittle); no entropy check (misses opaque tokens).

## R6. Provider & native-capability contract testing with FakeProvider

- **Decision**: Two shared, parametrized test suites — `ProviderContract` (run against every provider,
  including `FakeProvider`) and `NativeCapabilityContract` (run against every native capability). The
  `FakeProvider` advertises common `review`/`challenge` and one native `fake-native-capability`
  (including a deterministic write-capable and an "unavailable" variant) so both paths and the failure
  modes (`PROVIDER_CAPABILITY_UNSUPPORTED`, `PROVIDER_NATIVE_CAPABILITY_UNAVAILABLE`, redaction,
  cancellation accuracy) are provable with zero credentials.
- **Rationale**: Constitution VI + FR-032/033; makes CI deterministic and gives every future provider a
  ready-made conformance harness.
- **Alternatives**: Mock per test (duplicative, weaker guarantees).

## R7. Independent self-provider invocation

- **Decision**: Each execution records `{host, primaryAgent, provider, executionIdentity}`.
  `executionIdentity` is a distinct process/session token for the provider invocation. If the provider
  cannot be shown to run in a separate execution identity from the primary agent, the result carries
  `independent: false` and the operation returns/marks `INDEPENDENT_EXECUTION_UNAVAILABLE` for
  capabilities that assert independence (review/challenge/consult).
- **Rationale**: Constitution III + FR-019; prevents same-session answers being sold as independent.
- **Alternatives**: Trust provider id equality only (insufficient — same model can still be genuinely
  separate, or falsely "separate").

## R8. Configuration & secrets

- **Decision**: Layered config: built-in defaults → config file (`multiLlm` block: providers, defaults,
  per-native-capability enablement, timeouts, concurrency) → environment overrides. Secrets are **never**
  inline; providers read credentials from env or provider-native auth. Config validated with `zod`;
  invalid config → `INVALID_CONFIGURATION`.
- **Rationale**: FR-031; `zod` gives one schema reused for validation and typing.
- **Alternatives**: Env-only (poor ergonomics for defaults/enablement); secrets in file (rejected).

---

## Audit-gated items (resolved in delivery Phase 1, not here)

Per FR-034 / Constitution "Capability Verification Requirements", the following are produced by the
mandatory provider audit and recorded in a capability matrix before the real providers are frozen:
Claude/Codex/GLM available CLI/API/SDK & versions, auth models, the concrete native capability sets
(explicitly evaluating **Codex transfer** and **Codex rescue**, and whether "transfer" is a real
session handoff vs `context-export`), background/cancellation support per provider, workspace/sandbox
behavior, and result formats. The generic core and FakeProvider do not depend on these outcomes.

**All Technical Context unknowns resolved** — no remaining NEEDS CLARIFICATION.
