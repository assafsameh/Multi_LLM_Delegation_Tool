<!--
SYNC IMPACT REPORT
==================
Version change: (uninitialized template) → 1.0.0
Bump rationale: Initial ratification of the project constitution. MAJOR baseline (1.0.0).

Modified principles: N/A (initial adoption)
Added principles:
  - I. Two-Layer Capability Model (No Lowest-Common-Denominator)
  - II. Host & Provider Independence
  - III. Truthful Capability & Execution Reporting
  - IV. Safe-by-Default Access Control
  - V. Secret Protection at Provider Boundaries
  - VI. Deterministic, Provider-Agnostic Core
Added sections:
  - Project Purpose & Scope (project-wide mission, core idea, and growth trajectory —
    not scoped to a single feature)
  - Capability Verification Requirements
  - Development Workflow & Quality Gates
  - Governance

Templates requiring updates:
  - .specify/templates/plan-template.md ✅ aligned (Constitution Check reads constitution dynamically; no hardcoded principles)
  - .specify/templates/spec-template.md ✅ aligned (generic; no principle-specific content)
  - .specify/templates/tasks-template.md ✅ aligned (generic; no principle-specific content)
  - .claude/skills/speckit-*/SKILL.md ✅ no outdated/agent-locked references requiring change

Follow-up TODOs: None. RATIFICATION_DATE set to adoption date 2026-07-24 (new project).
-->

# Multi-LLM Delegation & Orchestration Constitution

This constitution governs the entire Multi-LLM Delegation & Orchestration project across all of its
features and releases — not any single feature. It supersedes ad-hoc practice. Where a principle
uses MUST / MUST NOT / SHOULD, those words carry their RFC 2119 meaning.

## Project Purpose & Scope

**Mission.** Build a provider-agnostic orchestrator that lets any primary AI coding agent collaborate
with other LLM providers as specialized peers — for independent review, adversarial challenge, task
delegation, focused consultation, context/session handoff where genuinely supported, background
execution, and provider-specific advanced workflows — with a unified task lifecycle and result
model. The project exists to *amplify* each provider's real strengths, never to flatten them into a
shared subset.

**Core idea.** Two complementary capability layers are first-class: a portable **Common Capability**
layer (semantically equivalent operations shared across providers) and a **Provider-Native
Capability** layer (capabilities unique to, or materially richer in, a specific model, CLI, SDK, or
runtime). Portability is used where semantics are genuinely equivalent; native power is preserved and
exposed everywhere else.

**Trajectory, not a single feature.** The orchestrator is designed to grow along several axes without
a core redesign:
- **Providers** — V1 targets Claude, Codex, and GLM; future providers (e.g. Kimi, Gemini, DeepSeek,
  and other CLI/API/agent runtimes) are added as peers with their own common and native capabilities.
- **Hosts** — Claude Code is the first host integration; future host adapters (Codex CLI, Gemini CLI,
  and other agent environments) invoke the same host-independent core.
- **Primary agents** — any supported agent may be the primary; a model may act as both primary agent
  and an independent external provider.
- **Capabilities** — the common and native catalogues expand over time as verified provider behavior
  is discovered.

This constitution binds every such addition. Individual features (including the V1 orchestrator core
and its providers) are specified and delivered through the Spec Kit workflow under these principles.

## Core Principles

### I. Two-Layer Capability Model (No Lowest-Common-Denominator)

The system MUST expose two first-class capability layers: a Common Capability layer (portable
semantics shared across providers) and a Provider-Native Capability layer (capabilities unique to
or materially richer in a specific provider). A capability MUST be classified as *common* only when
all three hold: (a) at least two providers expose sufficiently equivalent semantics, (b) a stable
provider-independent contract can represent it without losing important behavior, and (c) the
common mapping does not hide critical provider-specific semantics. Otherwise it MUST be *native*.

A capability MUST NOT be removed or withheld solely because another provider lacks an equivalent.
The system MUST NOT fake portability by placing a single-provider feature in the global command
namespace, and MUST NOT silently emulate a native capability with a weaker generic prompt unless
the caller explicitly requests emulation.

**Rationale**: The central design goal is to exploit each provider's real strengths. Reducing every
provider to a shared subset destroys the value the orchestrator exists to deliver.

### II. Host & Provider Independence

Host, Primary Agent, Provider, Capability, Transport, and Task are distinct concepts and MUST NOT
be conflated. Host adapters (e.g. Claude Code) MUST remain separate from Provider adapters (e.g.
ClaudeProvider): `XHostAdapter ≠ XProvider`. The orchestrator core MUST NOT depend on any specific
host and MUST NOT assume any specific primary agent. Claude is a provider on equal footing with
Codex, GLM, and future providers — never a privileged core implementation.

Core common logic MUST NOT branch on provider names or provider-specific fields; provider-specific
behavior MUST live inside provider extensions/adapters. Adding a new provider (with its own common
and native capabilities) MUST NOT require redesigning the core or rewriting common command logic.

**Rationale**: Independence is what allows any host and any primary agent to be swapped in, and new
providers to be added, without a core rewrite.

### III. Truthful Capability & Execution Reporting

The system MUST NOT misrepresent what it can do or what happened. Capability discovery MUST reflect
actual runtime availability: a capability unavailable due to missing transport, authentication, CLI
version, or environment MUST NOT be advertised as executable. Cancellation MUST NOT be reported as
successful when only orchestration waiting stopped; the distinct states (waiting stopped,
cancellation requested, provider accepted, process terminated) MUST NOT be collapsed, and
unsupported cancellation MUST return `CANCELLATION_NOT_SUPPORTED`.

A "session transfer" or "handoff" MUST NOT be advertised unless real context/session transfer
semantics exist; prompt/context copying MUST be labeled honestly (e.g. `context-export`). An
invocation MUST NOT be presented as an independent second opinion if it reuses the primary session;
where independence cannot be guaranteed it MUST surface `INDEPENDENT_EXECUTION_UNAVAILABLE`. All
external provider output is advisory: the system MUST NOT auto-apply findings, auto-merge code, or
treat multi-model agreement as truth.

**Rationale**: An orchestrator that overstates capabilities or fakes outcomes is worse than none —
users make decisions based on its reports, so honesty is a safety property.

### IV. Safe-by-Default Access Control

`review`, `challenge`, and `consult` are read-only and MUST remain read-only. `delegate` MUST
default to read-only; write access (`propose-changes`, `workspace-write`) MUST require explicit
authorization. Every native capability MUST declare its access mode explicitly, and write safety
MUST NOT be inferred from a capability's name. Retries MUST be bounded — no infinite retries;
authentication failures, invalid capabilities/input, and missing runtime requirements MUST NOT be
retried. Write-capable operations MUST NOT auto-retry unless idempotency is guaranteed.

**Rationale**: External agents acting on a workspace are high-risk; defaults must fail toward
non-destructive behavior and require deliberate opt-in for anything that mutates state.

### V. Secret Protection at Provider Boundaries

All context transmitted to an external provider MUST pass a secret-detection and redaction stage
covering API keys, passwords, tokens, private keys, credentials, sensitive environment variables,
and credential-bearing connection strings. Where a native capability's runtime controls
serialization such that redaction cannot be guaranteed, that boundary MUST be documented explicitly
and MUST require deliberate opt-in. Secrets MUST NOT be exposed silently.

**Rationale**: Sending code and context to third-party runtimes is the primary data-leak vector;
protection must be enforced at the boundary, not left to callers.

### VI. Deterministic, Provider-Agnostic Core

Normal (core) CI MUST run without live LLM credentials and MUST NOT depend on external provider
calls. A `FakeProvider` exercising both the common and native extension paths MUST exist and be
sufficient to prove core behavior. Every provider MUST pass the shared provider contract tests, and
every implemented native capability MUST pass the native capability contract tests. Live-provider
tests MUST be separate and opt-in.

**Rationale**: Deterministic, credential-free core tests keep the architecture honest about its
provider-agnostic boundaries and keep CI reliable and reproducible.

## Capability Verification Requirements

Provider capabilities MUST be derived from verified runtime behavior, never invented from model
intelligence or assumed symmetry. Before a provider's capability catalogue is frozen for a release,
a capability audit MUST be performed documenting: available CLI/API/SDK, authentication model,
common capabilities, unique native capabilities, session/thread support, context import/export,
background execution, cancellation, workspace access, sandbox behavior, tool support, version
dependencies, and result formats. Native capabilities MUST declare metadata including id,
description, access mode, background support, cancellation support, result type, applicable runtime
requirements, and stability (stable / experimental / deprecated). The system MUST NOT invent native
capabilities to make providers appear symmetrical.

## Development Workflow & Quality Gates

Feature work follows a discovery-first, phased delivery: capability discovery and audit precede
freezing capability decisions; the generic core is built and proven against `FakeProvider` before
real providers are integrated; context and secret-redaction boundaries are established before
provider-native context handling is enabled. Common capability results MUST be normalized into the
shared result envelope while native result richness is preserved alongside it (envelope + native
payload). Task lifecycle, status, result, timeout, and cancellation semantics MUST behave
consistently for both common and native tasks, respecting each provider's actual support. Changes
that touch a principle above MUST demonstrate compliance (or a justified, tracked exception) before
merge.

## Governance

This constitution supersedes conflicting practices. Amendments MUST be proposed with a written
rationale, reviewed, and versioned. Versioning follows semantic rules: **MAJOR** for
backward-incompatible governance or principle removals/redefinitions, **MINOR** for a newly added or
materially expanded principle/section, **PATCH** for clarifications and non-semantic refinements.

All plans, specs, and task sets produced via the Spec Kit workflow MUST be checked against these
principles; the `/speckit-plan` Constitution Check gate is the enforcement point, and unresolved
violations MUST be recorded in Complexity Tracking with justification or the work MUST be revised.
Reviews MUST verify compliance rather than assume it. Dependent Spec Kit templates
(`plan-template.md`, `spec-template.md`, `tasks-template.md`) MUST stay consistent with amendments.

**Version**: 1.0.0 | **Ratified**: 2026-07-24 | **Last Amended**: 2026-07-24
