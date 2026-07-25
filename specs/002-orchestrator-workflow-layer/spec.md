# Feature Specification: Orchestrator Workflow Layer

**Status**: Design (foundation to be built under TDD with FakeProvider; real rescue/handoff deferred)

**Depends on**: Feature 001 (core orchestrator, providers, host). Governed by the same
[constitution](../../.specify/memory/constitution.md).

## 1. Purpose

Add a third capability layer — **Orchestrator Workflows** — for bounded, multi-step, higher-level
operations composed from the existing common and native capabilities. Workflows are **provider-aware
but never provider-hardcoded**: a step declares the capability it needs, and the engine resolves
whether the selected provider offers it via the provider registry + capability discovery. There is no
`if provider === 'codex'` branching anywhere.

```
Primary Agent → Orchestrator Workflow → step(s) → Common and/or Native Capabilities → Provider(s) → Workflow Result
```

Three layers stay distinct: **Common** (review/challenge/delegate/consult), **Native** (e.g. Codex
`apply-diff`), **Workflows** (compose the first two). `rescue` and `handoff` are **workflows**, not
fabricated provider natives.

## 2. Architecture

- **WorkflowRegistry** — registers/looks up `WorkflowDefinition`s (code-defined, like capabilities).
- **WorkflowEngine** — validates the request, resolves per-step capabilities against the provider,
  runs steps sequentially (bounded, no recursion), propagates context/results, and produces a single
  advisory `WorkflowResult`.
- **Reuse, don't reinvent**: steps execute through the existing `CommonCapabilityEngine` /
  `NativeCapabilityEngine`, which already go through the shared `TaskManager`, `ProviderRouter`,
  retry policy, access policy, redaction (`buildContext` / native-context boundary), and result
  normalization. The workflow engine adds **no parallel execution system**.

## 3. Data model

- **WorkflowDefinition**: `id`, `description`, `steps: WorkflowStep[]`, `defaultAccessMode`.
- **WorkflowStep**:
  - `id` (unique within workflow)
  - `capabilityType: 'common' | 'native'`
  - `capabilityId` (e.g. `consult`, `review`, or a native id like `apply-diff`)
  - `accessMode?` (required access for the step; default `read-only`)
  - `optional?` (if the capability is unavailable or access is insufficient: skip when true, fail
    transparently when false)
  - `prepare(ctx) → StepInput` (pure: derives the step's `objective`/`input`/`nativeContext` from
    accumulated context)
  - `interpret?(result, ctx)` (pure: folds the step result back into context)
- **WorkflowContext**: `workflowId`, `providerId`, `objective`, `authorizedAccess`, `executionMode`,
  `data` (shared bag, redacted when fed to steps), `stepResults`.
- **WorkflowRequest**: `workflowId`, `providerId` (explicit in V1 or a configured default),
  `objective`, `accessMode?` (authorized; default `read-only`), `executionMode?`, `timeoutMs?`,
  `allowUnredacted?`, `execContext?`.
- **StepResult**: `stepId`, `capabilityType`, `capabilityId`, `status`
  (`completed | skipped | failed`), `summary?`, `skipReason?`, `error?`.
- **WorkflowResult** (advisory): `workflowId`, `provider`, `status`
  (`completed | failed | stopped | timed_out | cancelled`), `steps: StepResult[]`, `summary`,
  `metadata` (execution identity, durationMs, `advisory: true`).

## 4. Lifecycle & semantics

1. Resolve the workflow (`WORKFLOW_NOT_FOUND` otherwise) and the provider (existing
   `PROVIDER_NOT_FOUND`/`_DISABLED`/`_UNAVAILABLE`).
2. For each step, in order (bounded list, no recursion):
   - **Capability resolution** via discovery: is `capabilityId` actually available on the provider
     (common list / advertised+available native)? If not → skip (optional) or fail transparently
     (`PROVIDER_CAPABILITY_UNSUPPORTED` / `PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED`). **No silent
     emulation.**
   - **Access propagation**: a write step runs only if the workflow was authorized for write; else
     skip (optional) or stop. Write is never inferred or escalated.
   - **Timeout budget**: an overall deadline bounds the workflow; each step receives the remaining
     budget as its task timeout (enforced by the TaskManager). Exceeding the budget → `timed_out`.
   - **Execute** via the matching engine; **redaction** is inherited (objective→`buildContext`,
     native context→boundary with opt-in).
   - **Failure/stop**: a failed mandatory step stops the workflow (`failed`) and returns partial
     results; a failed optional step is recorded and execution continues.
   - **Result propagation**: `interpret` folds the step result into context for later steps.
3. **Cancellation**: an `AbortSignal` is honored between steps (deterministic stop → `cancelled`);
   mid-step cancellation delegates to the step's TaskManager task where supported.
4. **Advisory**: the aggregate result is advisory; the workflow never auto-applies or auto-merges.

## 5. Shared workflow contract (tests)

Every workflow definition + the engine must satisfy `WorkflowContract`:
- definition has an id, description, and ≥1 step; step ids are unique.
- each step declares `capabilityType` + `capabilityId` + access mode.
- the engine fails transparently on an unavailable mandatory capability (no emulation).
- write steps do not run without explicit authorization.
- the result is advisory and carries structured per-step status.
- unknown workflow → `WORKFLOW_NOT_FOUND`.

## 6. First workflows (design only — implement after foundation review)

- **rescue**: diagnose (`consult`/`delegate`, read-only) → propose-fix (`delegate`, read-only) →
  apply-fix (native `apply-diff` **or** `delegate` workspace-write — resolved from the provider, not
  hardcoded; conditional on explicit write authorization) → verify (`review`, read-only). Not
  Codex-only; if the selected provider lacks a required capability, fail transparently.
- **handoff** (generic; not "transfer"): extract transferable context → redact/normalize → build
  handoff package → deliver to the selected provider. Report the **achieved mode** honestly —
  `context-only`, `new-provider-session`, or `native-session-transfer` — and only claim
  `native-session-transfer` when the provider genuinely supports it. Never label context copying as
  session transfer. Preserve execution-identity/independence honesty.

Target surface: `/ai:workflow <id> --provider <p> [--access <mode>] [...]`.

## 7. Out of scope

Recursive/unbounded workflows, consensus/voting, autonomous provider selection, durable storage,
metrics/tracing, new providers, `transfer`/`rescue` as fabricated provider natives.
