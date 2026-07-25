# Quickstart & Validation Guide: Multi-LLM Orchestrator (V1)

This guide proves the feature works end-to-end **without any live LLM credentials**, using the
`FakeProvider`. It validates both the common and native paths and the key safety guarantees. Full
implementation lives in `tasks.md` / the implementation phase; this is a run/validation guide.

## Prerequisites

- Node.js 20 LTS, `npm` (or `pnpm`)
- Repository checked out on branch `001-multi-llm-orchestrator`
- **No provider credentials required** for core validation (Constitution VI / FR-032)

## Setup

```bash
npm install
npm run build
```

## 1. Deterministic core test suite (no credentials)

```bash
npm test            # unit + contract suites, must pass with zero LLM credentials
```

**Expected**: green. Includes `ProviderContract` (run against `FakeProvider`) and
`NativeCapabilityContract` (run against `fake-native-capability`). Validates SC-007, SC-008, FR-032/033.

## 2. Capability discovery is runtime-aware (SC-004, FR-013/014)

```bash
ai-orch capabilities --json
ai-orch capabilities --provider fake --json
```

**Expected**: `fake` lists common `review`, `challenge` and native `fake-native-capability`. Then
disable the fake native capability in config and re-run — it MUST disappear from the advertised set
(not shown as available).

## 3. Common capability, read-only + normalized result (US1; FR-005, FR-021, SC-002)

```bash
ai-orch review --provider fake --objective "review sample diff" --json
```

**Expected**: an `OrchestratorResult` with `capabilityType: common`, `findings[]` using shared
severity/category, `metadata.advisory: true`, and **no** workspace modification.

## 4. Secret redaction on outbound context (US1; FR-026, SC-003, SC-012)

```bash
# context deliberately seeded with a fake API key / token
ai-orch consult --provider fake --objective "check config" --with-fixture secrets --debug-outbound
```

**Expected**: the captured outbound context and the emitted logs contain `«redacted:*»` placeholders,
never the raw secret values.

## 5. Delegate defaults read-only; write is explicit (US2; FR-006, SC-002)

```bash
ai-orch delegate --provider fake --objective "attempt file change"          # read-only default
ai-orch delegate --provider fake --objective "attempt file change" --access workspace-write
```

**Expected**: first run proposes changes without writing; second run writes only under the explicit
`workspace-write` authorization.

## 6. Native invocation + preservation + transparent failure (US4; FR-010/011/021)

```bash
ai-orch native --provider fake --capability fake-native-capability --input '{"ok":true}' --json
ai-orch native --provider fake --capability does-not-exist --json          # expect error
ai-orch native --provider fake --capability fake-native-capability --input '{"bad":1}' --json
```

**Expected**: (1) envelope with preserved `nativeResult`; (2) `PROVIDER_NATIVE_CAPABILITY_NOT_FOUND`;
(3) `PROVIDER_NATIVE_INPUT_INVALID` — no silent emulation.

## 7. Background task lifecycle, concurrency & timeout (US5; FR-035/036/037, SC-010/011)

```bash
TID=$(ai-orch review --provider fake --background --json | jq -r .taskId)
ai-orch status "$TID"
ai-orch result "$TID"
ai-orch cancel "$TID"                                # honest outcome
```

**Expected**: task moves `queued → running → completed`; submitting > 4 tasks queues the excess
deterministically (never exceeding the limit); a task with a tiny timeout budget reports
`TASK_TIMED_OUT` without claiming process termination; `cancel` on a non-cancellable fake variant
returns `CANCELLATION_NOT_SUPPORTED`. After restart, `status <old-id>` returns `TASK_NOT_FOUND`.

## 8. Independence honesty (FR-019)

```bash
ai-orch review --provider fake --as-self --json
```

**Expected**: when independent execution can't be guaranteed, the result is flagged `independent:false`
/ returns `INDEPENDENT_EXECUTION_UNAVAILABLE` rather than posing as an independent opinion.

## 9. Architecture boundary check (Constitution II, SC-006)

```bash
npm run lint:boundaries      # dependency-cruiser / no-restricted-imports
```

**Expected**: fails if `core/` imports from `providers/`, `hosts/`, or `transports/`. Adding the fake
provider required **zero** edits to the common engine.

---

**Live-provider validation (opt-in, not part of default CI)**: with real credentials configured,
`INTEGRATION=1 npm run test:integration` exercises Claude/Codex/GLM common capabilities and audited
native capabilities. These tests are excluded from the credential-free core suite (FR-032, FR-034).
