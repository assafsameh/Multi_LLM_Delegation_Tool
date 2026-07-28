---
description: "Task list for Multi-LLM Orchestrator (V1)"
---

# Tasks: Multi-LLM Orchestrator (V1)

**Input**: Design documents from `specs/001-multi-llm-orchestrator/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: INCLUDED. The constitution (Principle VI, FR-032/033) mandates deterministic, credential-free
contract + unit tests; test tasks are therefore first-class here, not optional.

**Organization**: Tasks are grouped by user story. User stories US1–US5 are implemented and validated
against the deterministic `FakeProvider` (no credentials). Real provider adapters (Claude/Codex/GLM)
and the Claude Code host are a later cross-cutting integration phase gated by the mandatory provider
audit (FR-034).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US5; Setup/Foundational/Integration/Polish carry no story label

## Path Conventions

Single TypeScript project. Source in `src/`, tests in `tests/`, per plan.md Project Structure.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and tooling.

- [x] T001 Initialize Node 20 / TypeScript 5 ESM project: `package.json`, `tsconfig.json`, npm scripts (`build`, `test`, `lint`, `lint:boundaries`) at repo root
- [x] T002 [P] Add dependencies (`zod`, `execa`, `pino`) and dev deps (`vitest`, `eslint`, `dependency-cruiser`, `typescript`) in `package.json`
- [x] T003 [P] Configure `vitest` (`vitest.config.ts`) with `tests/unit`, `tests/contract`, and an opt-in (env-gated) `tests/integration` project
- [x] T004 [P] Configure ESLint + `dependency-cruiser` boundary rule in `.dependency-cruiser.cjs` failing when `src/core/**` imports from `src/providers/**`, `src/hosts/**`, or `src/transports/**` (Constitution II)
- [x] T005 Create source skeleton directories per plan.md: `src/core/{capabilities,tasks,providers,context,results,errors,logging,config}`, `src/providers/{fake,claude,codex,glm}`, `src/transports/{cli,http}`, `src/hosts/claude-code`, `tests/{unit,contract,integration}`
- [x] T006 Create `ai-orch` CLI skeleton (`bin/ai-orch.ts` + `src/cli/dispatcher.ts`) with arg parsing and `--json` output; commands registered per story

**Checkpoint**: Project builds; empty test run is green.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Provider-agnostic core primitives shared by ALL user stories. **No user story can begin
until this phase is complete.**

- [x] T007 [P] Implement error model in `src/core/errors/error-codes.ts` and `src/core/errors/orchestrator-error.ts` per `contracts/error-model.md`
- [x] T008 [P] Define core enums/types (CapabilityType, CommonCapabilityId, AccessMode, ExecutionMode, TaskStatus, Severity, FindingCategory, Stability) in `src/core/capabilities/types.ts` per data-model.md
- [x] T009 [P] Implement `OrchestratorResult` envelope and `Finding` in `src/core/results/result.ts` and `src/core/results/finding.ts` per `contracts/result-envelope.md`
- [x] T010 [P] Implement config schema + loader (`zod`) in `src/core/config/config-schema.ts` and `src/core/config/config-loader.ts` (providers, defaults, nativeCapabilities enablement, timeouts, concurrency; no inline secrets; `INVALID_CONFIGURATION`) per FR-031
- [x] T011 [P] Implement structured secret-safe logger in `src/core/logging/logger.ts` (`pino`) with a redaction serializer seam per FR-038
- [x] T012 Implement `ContextRedactor` in `src/core/context/context-redactor.ts` (regex + entropy detection, typed `«redacted:*»` placeholders); export the serializer used by T011 per FR-026
- [x] T013 [P] Implement native-context boundary in `src/core/context/native-context-adapter.ts` with `redactionGuaranteed` handling + opt-in gate per FR-026
- [x] T014 Implement `LlmProvider` base contract + `ProviderHealth`, `CommonCapabilityRequest`, `NativeCapabilityRequest`, `ProviderResponse`, `CancelResult` in `src/core/providers/provider.ts` per `contracts/provider-contract.md`
- [x] T015 [P] Implement `NativeCapabilityDescriptor` + input validation in `src/core/capabilities/native-capability.ts` per `contracts/native-capability.md`
- [x] T016 [P] Implement capability registry in `src/core/capabilities/capability-registry.ts`
- [x] T017 Implement provider registry in `src/core/providers/provider-registry.ts` (identity, enabled, health, common/native capabilities, transport metadata; `PROVIDER_NOT_FOUND`/`PROVIDER_DISABLED`) per FR-015/017
- [x] T018 [P] Implement task models in `src/core/tasks/common-task.ts`, `src/core/tasks/native-task.ts`, `src/core/tasks/task-status.ts` (separate models — FR-020)
- [x] T019 Implement task-manager foundation in `src/core/tasks/task-manager.ts` (in-memory session store, id generation, lifecycle states, `TASK_NOT_FOUND`) per FR-035
- [x] T020 [P] Implement result normalizer in `src/core/results/result-normalizer.ts` (normalize common findings; preserve `nativeResult`/`providerStatus`) per FR-021
- [x] T021 Implement `FakeProvider` in `src/providers/fake/fake-provider.ts` (common `review`/`challenge`; native `fake-native-capability` with write-capable and "unavailable" variants) per FR-032
- [x] T022 [P] Implement shared `ProviderContract` suite in `tests/contract/provider-contract.test.ts` per `contracts/provider-contract.md`
- [x] T023 [P] Implement shared `NativeCapabilityContract` suite in `tests/contract/native-capability-contract.test.ts` per `contracts/native-capability.md`
- [x] T024 Wire and run both contract suites against `FakeProvider`; confirm green with zero credentials (SC-007/008)

**Checkpoint**: Core primitives + FakeProvider pass shared contracts credential-free. User stories can now begin.

---

## Phase 3: User Story 1 - Independent cross-provider opinion (Priority: P1) 🎯 MVP

**Goal**: Run `review`/`challenge`/`consult` against a chosen provider, read-only, with redacted
context, returning a normalized advisory result; flag non-independent invocations honestly.

**Independent Test**: `ai-orch review --provider fake …` returns a normalized result, makes no workspace
change, redacts secrets in outbound context, and returns `INDEPENDENT_EXECUTION_UNAVAILABLE` when
independence can't be guaranteed.

### Tests for User Story 1

- [x] T025 [P] [US1] Unit test: `review`/`challenge`/`consult` are read-only and return normalized findings against FakeProvider in `tests/unit/common-capabilities.test.ts`
- [x] T026 [P] [US1] Unit test: outbound context redaction (no raw secrets in payload or logs) in `tests/unit/redaction-outbound.test.ts`
- [x] T027 [P] [US1] Unit test: independence honesty → `INDEPENDENT_EXECUTION_UNAVAILABLE` in `tests/unit/independence.test.ts`
- [x] T028 [P] [US1] Unit test: unsupported common capability → `PROVIDER_CAPABILITY_UNSUPPORTED` (no emulation) in `tests/unit/common-unsupported.test.ts`

### Implementation for User Story 1

- [x] T029 [US1] Implement focused `ContextBuilder` in `src/core/context/context-builder.ts` (objective/diff/changed files/tests/specs; never whole repo; pipes through redactor) per FR-007
- [x] T030 [US1] Implement common capability definitions `review`/`challenge`/`consult` (read-only) in `src/core/capabilities/common-capabilities.ts` per `contracts/common-capability.md`
- [x] T031 [US1] Implement common `ProviderRouter` in `src/core/providers/provider-router.ts` (resolve provider → enabled → health → dispatch; no provider-name branching) per FR-016
- [x] T032 [US1] Implement `ExecutionIdentity` + independence check in `src/core/providers/execution-identity.ts` per FR-019
- [x] T033 [US1] Implement the common capability engine flow (build context → redact → route → execute → normalize → advisory envelope) wiring T029–T032 in `src/core/capabilities/common-engine.ts`
- [x] T034 [US1] Add CLI handlers `review`, `challenge`, `consult` in `src/cli/commands/common.ts` (read-only; `--provider`) per `contracts/host-commands.md`

**Checkpoint**: US1 fully functional and independently testable against FakeProvider (MVP core path).

---

## Phase 4: User Story 2 - Delegate with controlled access (Priority: P2)

**Goal**: `delegate` defaults read-only; write access is explicit; results advisory; bounded/no-auto retry.

**Independent Test**: `ai-orch delegate --provider fake …` runs read-only by default; with `--access
workspace-write` it may write; no auto-apply/merge occurs.

### Tests for User Story 2

- [x] T035 [P] [US2] Unit test: delegate default read-only; write only with explicit access mode in `tests/unit/delegate-access.test.ts`
- [x] T036 [P] [US2] Unit test: results are advisory (no auto-apply) + retry policy (no auto-retry for writes unless idempotent; bounded transient) in `tests/unit/delegate-advisory-retry.test.ts`

### Implementation for User Story 2

- [x] T037 [US2] Add `delegate` common capability + access-mode resolution (default read-only; explicit `propose-changes`/`workspace-write`) in `src/core/capabilities/common-capabilities.ts` per FR-006
- [x] T038 [US2] Implement access-mode enforcement gate (pre-dispatch) in `src/core/capabilities/access-policy.ts` per FR-005/006/027
- [x] T039 [US2] Implement retry policy module in `src/core/providers/retry-policy.ts` (no-retry codes; bounded transient; write auto-retry disabled unless idempotent) per FR-029
- [x] T040 [US2] Add CLI handler `delegate` with `--access <mode>` in `src/cli/commands/common.ts` per `contracts/host-commands.md`

**Checkpoint**: US1 + US2 both work independently against FakeProvider.

---

## Phase 5: User Story 3 - Capability discovery (Priority: P2)

**Goal**: `/ai:capabilities` lists each enabled provider's common + native capabilities, filtered by
real runtime availability.

**Independent Test**: `ai-orch capabilities` lists FakeProvider capabilities; disabling a capability's
runtime requirement removes it from the advertised set.

### Tests for User Story 3

- [x] T041 [P] [US3] Unit test: discovery lists common + native separately per provider in `tests/unit/discovery-list.test.ts`
- [x] T042 [P] [US3] Unit test: unavailable capability (unmet runtime requirement/disabled) is NOT advertised in `tests/unit/discovery-availability.test.ts` per SC-004

### Implementation for User Story 3

- [x] T043 [US3] Implement runtime-aware `CapabilityDiscovery` in `src/core/capabilities/capability-discovery.ts` (resolve availability from provider health + runtime requirements + config enablement) per FR-013/014
- [x] T044 [US3] Add CLI handler `capabilities [--provider <id>]` in `src/cli/commands/capabilities.ts` per `contracts/host-commands.md`

**Checkpoint**: US1–US3 independently testable.

---

## Phase 6: User Story 4 - Native capability invocation (Priority: P3)

**Goal**: Invoke native capabilities via the explicit `/ai:native` namespace with ordered validation,
schema-checked input, common envelope + preserved native payload, and transparent failure.

**Independent Test**: `ai-orch native --provider fake --capability fake-native-capability …` returns a
preserved `nativeResult`; unknown/invalid inputs return the correct native errors without emulation.

### Tests for User Story 4

- [x] T045 [P] [US4] Unit test: native validation pipeline order + error codes (`_NOT_FOUND`/`_UNAVAILABLE`/`_INPUT_INVALID`/`_RUNTIME_REQUIREMENT_MISSING`) in `tests/unit/native-validation.test.ts` per FR-010/011
- [x] T046 [P] [US4] Unit test: native result preservation in the common envelope in `tests/unit/native-result-preserve.test.ts` per FR-021
- [x] T047 [P] [US4] Unit test: no silent emulation of unavailable native capability in `tests/unit/native-no-emulation.test.ts` per FR-003

### Implementation for User Story 4

- [x] T048 [US4] Implement `NativeDispatcher` with ordered validation pipeline in `src/core/providers/native-dispatcher.ts` per `contracts/native-capability.md`
- [x] T049 [US4] Implement native input validation against descriptor `inputSchema` (`zod`) in `src/core/capabilities/native-capability.ts` (extend T015) per FR-011
- [x] T050 [US4] Wire native execution through native-context adapter + result normalizer (preserve `nativeResult`) in `src/core/capabilities/native-engine.ts`
- [x] T051 [US4] Add CLI handler `native --provider --capability [--input <json>]` in `src/cli/commands/native.ts` per `contracts/host-commands.md`

**Checkpoint**: US1–US4 independently testable.

---

## Phase 7: User Story 5 - Task lifecycle & background management (Priority: P3)

**Goal**: Background execution, `status`/`result`/`cancel`, bounded concurrency (default 4), and
timeouts (5min fg / 30min bg) with honest cancellation and timeout states.

**Independent Test**: Start a background task, poll status through its lifecycle, retrieve result,
cancel; over-limit tasks queue; tiny-budget task reports `TASK_TIMED_OUT`; non-cancellable returns
`CANCELLATION_NOT_SUPPORTED`.

### Tests for User Story 5

- [x] T052 [P] [US5] Unit test: background lifecycle transitions (created→…→completed) + status/result retrieval in `tests/unit/task-lifecycle.test.ts`
- [x] T053 [P] [US5] Unit test: bounded concurrency queues excess deterministically (default 4) in `tests/unit/concurrency.test.ts` per SC-010
- [x] T054 [P] [US5] Unit test: timeouts → `TASK_TIMED_OUT` without claiming process termination (fake timers) in `tests/unit/timeouts.test.ts` per SC-011
- [x] T055 [P] [US5] Unit test: cancellation outcome states; unsupported → `CANCELLATION_NOT_SUPPORTED` in `tests/unit/cancellation.test.ts` per FR-025

### Implementation for User Story 5

- [x] T056 [US5] Extend task-manager with bounded worker pool + FIFO queue (configurable, default 4) in `src/core/tasks/task-manager.ts` per FR-037
- [x] T057 [US5] Implement per-task timeout budgets (5min fg / 30min bg, overridable per provider/capability/task) via `AbortController` in `src/core/tasks/timeout.ts` per FR-036
- [x] T058 [US5] Implement honest cancellation mapping (`CancelResult` → task status) in `src/core/tasks/cancellation.ts` per FR-025
- [x] T059 [US5] Add background execution mode (`--background`) to common + native engines (reject when capability lacks `supportsBackground`) per FR-023 — **depends on T033, T050** (shared engine files; do not run in parallel with them)
- [x] T060 [US5] Add CLI handlers `status`/`result`/`cancel` in `src/cli/commands/tasks.ts` per `contracts/host-commands.md`

**Checkpoint**: All five user stories independently functional against FakeProvider; SC-010/011 verified.

---

## Phase 8: Real Provider Adapters & Host Integration (cross-cutting)

**Purpose**: Realize the DoD — real providers + Claude Code host — applying the mandatory audit. These
serve all stories; live tests are opt-in and excluded from the credential-free core suite.

**Story realization mapping**: T064/T066/T068 → common-capability stories (US1–US3, US5) with real
providers · T065/T067/T068 native capabilities → US4 · T068 also validates US1 independence · T069
contracts → US4 conformance · T070/T071 → host surface for US1–US5 · T072 → live validation of US1–US5.

- [x] T061 Conduct provider capability audit (Claude, Codex, GLM, Claude Code host) and record `specs/001-multi-llm-orchestrator/capability-matrix.md` — for each capability capture transport, read/write, background, cancellation, runtime requirements, stability, AND the **common-vs-native classification decision with justification against the FR-002 rule** (≥2 providers equivalent + provider-independent contract + no hidden semantics); explicitly evaluate Codex transfer/rescue and transfer-vs-context-export. Freezes V1 capability decisions per FR-002/FR-034
- [x] T062 [P] Implement `CliTransport` (subprocess via `execa`) in `src/transports/cli/cli-transport.ts`
- [x] T063 [P] Implement `HttpTransport` (fetch) in `src/transports/http/http-transport.ts`
- [x] T064 Implement `CodexProvider` common capabilities in `src/providers/codex/codex-provider.ts` (CliTransport) + register
- [x] T065 [P] Implement audited Codex native capabilities in `src/providers/codex/native/` (e.g. `transfer.ts`, `rescue.ts`) with correct access modes and honest naming, per capability-matrix
- [x] T066 Implement `GlmProvider` common capabilities in `src/providers/glm/glm-provider.ts` (HttpTransport) + register
- [x] T067 [P] Implement any audited GLM native capabilities in `src/providers/glm/native/` per capability-matrix (do not invent parity with Codex)
- [x] T068 Implement `ClaudeProvider` (independent invocation) in `src/providers/claude/claude-provider.ts` + audited native capabilities in `src/providers/claude/native/`; validate self-provider independence semantics per FR-019
- [x] T069 [P] Run `ProviderContract` + `NativeCapabilityContract` suites against Codex, GLM, Claude providers (SC-008)
- [x] T070 Implement Claude Code host adapter (`/ai:*` slash commands over the CLI) in `src/hosts/claude-code/claude-code-host.ts` + `src/hosts/claude-code/commands/` per `contracts/host-commands.md` (no invented registration)
- [x] T071 [P] Add optional MCP tool surface mirroring the CLI in `src/hosts/claude-code/mcp/` per research R2
- [x] T072 [P] Add opt-in live integration tests (env-gated) for Claude/Codex/GLM common + audited native capabilities in `tests/integration/` per FR-032/FR-034

**Checkpoint**: Real providers + host operational; live tests pass when credentials present.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [x] T073 [P] Secret-redaction regression corpus + test in `tests/unit/redaction-corpus.test.ts` (SC-003/012)
- [x] T074 [P] Concurrency + timeout edge cases and provider-specific concurrency limits in `tests/unit/concurrency-edge.test.ts`
- [x] T075 [P] Error normalization + retry-boundary tests across common/native in `tests/unit/error-normalization.test.ts`
- [x] T076 Verify `lint:boundaries` fails on a deliberate `core/`→`providers/` import (SC-006) and document in CI (`.github/workflows/ci.yml` + guard test `tests/unit/boundary-guard.test.ts`)
- [x] T077 [P] Author `README.md` usage + configuration docs (config block, env-based credentials) referencing `contracts/`
- [x] T078 Run `quickstart.md` scenarios 1–9 end-to-end against FakeProvider and confirm expected outcomes (`tests/unit/quickstart-scenarios.test.ts`)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (P1)** → no deps.
- **Foundational (P2)** → depends on Setup; **blocks all user stories**.
- **User Stories (P3–P7)** → all depend on Foundational. US1 is the MVP. US2–US5 build on US1's engine
  but are independently testable; they may proceed in parallel once Foundational is done.
- **Integration (P8)** → depends on the core capability paths (US1, US4) and task manager (US5); the
  audit (T061) gates T064–T069.
- **Polish (P9)** → depends on desired stories + integration being complete.

### Story dependencies

- **US1 (P1)**: after Foundational — no dependency on other stories.
- **US2 (P2)**: uses US1's common engine (T033) but is independently testable.
- **US3 (P2)**: uses provider registry + health (Foundational); independent of US1/US2.
- **US4 (P3)**: uses native descriptor/registry (Foundational) + normalizer; independent path.
- **US5 (P3)**: extends task manager (Foundational); applies to both common and native engines.

### Within each story

- Tests (listed first) should be written and fail before implementation (constitution TDD).
- Models/types before services; services before CLI handlers.

## Parallel Opportunities

- **Setup**: T002, T003, T004 in parallel.
- **Foundational**: T007, T008, T009, T010, T011 in parallel; then T013, T015, T016, T018, T020 in
  parallel; T022, T023 in parallel.
- **US1 tests**: T025–T028 in parallel. **US4 tests**: T045–T047 in parallel. **US5 tests**: T052–T055
  in parallel.
- **Integration**: T062/T063 (transports) in parallel; T065, T067, T069, T071, T072 in parallel where files differ.
- Once Foundational is done, US2/US3/US4/US5 test-authoring can proceed in parallel across developers.

## Parallel Example: User Story 1

```bash
# Author US1 tests together (all different files, no interdependency):
Task: "T025 read-only/normalized common-capabilities.test.ts"
Task: "T026 outbound redaction redaction-outbound.test.ts"
Task: "T027 independence independence.test.ts"
Task: "T028 unsupported common-unsupported.test.ts"
```

## Implementation Strategy

### MVP scope

- **Validation MVP**: Setup + Foundational + **US1**, proven against `FakeProvider` (credential-free).
- **First user-valuable slice**: the above **plus** the audit (T061) and one real provider (Codex,
  T062/T064/T065) wired into `/ai:review` — this delivers a genuine independent cross-provider opinion.

### Incremental delivery

1. Setup + Foundational → core proven on FakeProvider.
2. US1 → independent-opinion path (MVP).
3. US2 → controlled delegation.
4. US3 → discovery. 5. US4 → native path. 6. US5 → lifecycle.
7. Integration (real providers + host) → user-facing product.
8. Polish/hardening.
