# Implementation Plan: Multi-LLM Orchestrator (V1)

**Branch**: `001-multi-llm-orchestrator` | **Date**: 2026-07-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-multi-llm-orchestrator/spec.md`

## Summary

Build a provider-agnostic Multi-LLM Orchestrator that lets a primary AI coding agent invoke other LLM
providers (Claude, Codex, GLM in V1) as peers through two separate capability paths: portable **common
capabilities** (`review`, `challenge`, `delegate`, `consult`) and explicit **provider-native
capabilities** (`/ai:native --provider … --capability …`). The technical approach is a host- and
provider-independent TypeScript core (registry, routers, task manager, context builder + redactor,
result envelope, error model) exercised entirely by a deterministic `FakeProvider`, with provider
adapters wrapping provider-specific transports (CLI/HTTP/SDK) and a Claude Code host adapter exposing
the `/ai:*` command surface. Tasks are in-memory/session-scoped, run under a bounded concurrency pool
with per-task timeouts, and every outbound context passes secret redaction. All provider output is
advisory.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 20 LTS (ESM).

**Primary Dependencies**: `zod` (schema validation for native capability inputs, config, result
envelope) · `execa` (CLI/subprocess transport) · native `fetch`/`undici` (HTTP transport) · `vitest`
(testing) · `pino` structured logger with a redaction serializer. No web framework; the core is a
plain TypeScript library + CLI.

**Storage**: In-memory only (session-scoped task/result store) — no durable persistence in V1 (FR-035).

**Testing**: `vitest` for unit + contract tests; shared provider-contract and native-capability-contract
suites; live-provider integration tests behind an opt-in env flag (excluded from default CI).

**Target Platform**: Local developer machine (Linux/macOS) where the host agent (Claude Code) runs;
providers reached via local CLIs and/or HTTP APIs.

**Project Type**: Single project — TypeScript library + CLI + Claude Code host adapter (single package,
enforced internal module boundaries).

**Performance Goals**: Orchestrator overhead negligible relative to provider latency; an **advisory
target** (not a gated Success Criterion) of < 50 ms orchestrator-side overhead per task, excluding
provider execution. Bounded concurrency default 4 (FR-037).

**Constraints**: Default timeouts 5 min foreground / 30 min background, configurable and overridable
(FR-036); no secrets in logs or outbound context (FR-026, FR-038); core must run with zero live LLM
credentials (FR-032); core common logic must not branch on provider identity (FR-016).

**Scale/Scope**: V1 = 3 providers + 1 fake provider, 4 common capabilities, generic native path +
audited native capabilities (Codex transfer/rescue evaluated), 1 host adapter, ~9 command surfaces.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution v1.0.0 — six principles + verification/workflow gates:

| # | Principle | Gate | Status |
|---|-----------|------|--------|
| I | Two-Layer Capability Model | Separate Common Capability Engine and Native Capability Dispatcher; classification rule applied; no faked portability; no silent emulation | PASS — distinct engines & routers in `core/`; native only via explicit namespace |
| II | Host & Provider Independence | `core/` imports nothing from `hosts/` or `providers/`; host ≠ provider; no provider-name branching; new provider adds no core edits | PASS — dependency direction enforced (hosts→core, providers→core; core→neither) |
| III | Truthful Capability & Execution Reporting | Runtime-aware discovery; honest cancellation states; advisory-only results; honest transfer labeling; `INDEPENDENT_EXECUTION_UNAVAILABLE` | PASS — availability resolver + cancellation state model + advisory envelope |
| IV | Safe-by-Default Access Control | read-only defaults for review/challenge/consult/delegate; explicit write; native declares access; bounded/no-auto retries | PASS — access-mode enforced pre-dispatch; retry policy module |
| V | Secret Protection at Boundaries | Redaction stage on all outbound context; documented opt-in where redaction not guaranteed | PASS — `context/redactor` in the send path; native-context boundary flagged |
| VI | Deterministic, Provider-Agnostic Core | FakeProvider exercises both paths; credential-free core CI; shared contract tests | PASS — FakeProvider is a first-class fixture; live tests opt-in |
| — | Capability Verification Requirements | V1 native catalogue derived from provider audit; no invented capabilities; descriptors carry stability/runtime metadata | PASS — audit is delivery Phase 1 gate; capabilities marked audit-sourced |
| — | Workflow & Quality Gates | Discovery-first; core proven on FakeProvider before real providers; envelope + native preservation | PASS — phased delivery mirrors constitution |

**Result**: PASS (initial). No violations. Complexity Tracking not required.

**Post-Design Re-check (after Phase 1)**: PASS. The generated `data-model.md` and `contracts/`
preserve every gate — separate common/native contracts (I), `core/` importing nothing from
`providers/`/`hosts/` with a lint boundary check (II), runtime-aware discovery + honest
cancellation/independence contracts (III), explicit access modes + retry policy (IV), redaction in the
send/log path with a native opt-in flag (V), and `FakeProvider`-driven contract suites (VI). No new
complexity introduced.

## Project Structure

### Documentation (this feature)

```text
specs/001-multi-llm-orchestrator/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
│   ├── provider-contract.md
│   ├── common-capability.md
│   ├── native-capability.md
│   ├── result-envelope.md
│   ├── error-model.md
│   └── host-commands.md
├── checklists/
│   └── requirements.md  # From /speckit-specify
└── tasks.md             # /speckit-tasks output (not created here)
```

### Source Code (repository root)

```text
src/
├── core/                         # Host- and provider-independent. Depends on nothing outside core/.
│   ├── capabilities/
│   │   ├── common-capabilities.ts    # review/challenge/delegate/consult definitions
│   │   ├── native-capability.ts      # NativeCapabilityDescriptor + validation
│   │   ├── capability-registry.ts
│   │   └── capability-discovery.ts   # runtime-aware availability resolution
│   ├── tasks/
│   │   ├── common-task.ts
│   │   ├── native-task.ts
│   │   ├── task-manager.ts            # in-memory store, bounded pool, timeouts, lifecycle
│   │   └── task-status.ts
│   ├── providers/
│   │   ├── provider.ts                # LlmProvider base contract
│   │   ├── provider-registry.ts
│   │   ├── provider-router.ts         # common path
│   │   ├── native-dispatcher.ts       # native path
│   │   └── provider-capabilities.ts
│   ├── context/
│   │   ├── context-builder.ts         # common context (focused, not whole repo)
│   │   ├── native-context-adapter.ts  # provider-specific context boundary
│   │   └── context-redactor.ts        # secret detection + redaction
│   ├── results/
│   │   ├── result.ts                  # OrchestratorResult envelope
│   │   ├── finding.ts
│   │   └── result-normalizer.ts       # normalize common; preserve native payload
│   ├── errors/
│   │   ├── error-codes.ts
│   │   └── orchestrator-error.ts
│   ├── logging/
│   │   └── logger.ts                  # structured, secret-safe
│   └── config/
│       ├── config-loader.ts
│       └── config-schema.ts
├── providers/                    # Provider adapters. Depend on core/ + transports/ only.
│   ├── fake/fake-provider.ts         # deterministic; common + native paths
│   ├── claude/{claude-provider.ts, common/, native/}
│   ├── codex/{codex-provider.ts, common/, native/{transfer.ts, rescue.ts}}
│   └── glm/{glm-provider.ts, common/, native/}
├── transports/                   # CLI/HTTP transports. No capability logic.
│   ├── cli/
│   └── http/
└── hosts/                        # Host adapters. Depend on core/ only.
    └── claude-code/
        ├── claude-code-host.ts
        └── commands/                 # /ai:review, /ai:native, /ai:capabilities, ...

tests/
├── unit/
├── contract/                     # ProviderContract + NativeCapabilityContract suites
└── integration/                  # live-provider, opt-in
```

**Structure Decision**: Single TypeScript project with four top-level layers (`core/`, `providers/`,
`transports/`, `hosts/`). The critical architectural rule (Constitution II) is enforced by dependency
direction — `core/` depends on nothing outside itself; `providers/` and `hosts/` depend on `core/`;
they never depend on each other. An ESLint `no-restricted-imports` boundary (or dependency-cruiser
rule) fails CI if `core/` imports from `providers/`, `hosts/`, or `transports/`, mechanically proving
host/provider independence.

## Complexity Tracking

> No constitution violations — table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| — | — | — |
