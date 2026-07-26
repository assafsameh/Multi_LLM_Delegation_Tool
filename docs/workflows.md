# Orchestrator Workflow Layer (V1)

Workflows are the third capability layer, composing the first two:

```
Common Capabilities  +  Provider-Native Capabilities  +  Orchestrator Workflows
```

```
Primary Agent → Orchestrator Workflow → step(s) → Common and/or Native Capabilities → Provider(s) → Workflow Result
```

Workflows are **provider-aware but never provider-hardcoded**: each step declares the capability it
needs, and the engine resolves availability from **capability discovery** (by capability id, never by
provider name). Steps execute through the existing common/native engines, so they reuse the shared
`TaskManager`, retry policy, access policy, redaction boundary, timeout budget, and normalized result
envelope. There is **no** second lifecycle/retry/redaction/cancellation system.

Canonical surface (long-lived host / CLI):

```
/ai:workflow rescue  --provider <id> --prompt "<problem>" [--access read-only|workspace-write] [--timeout-ms <n>]
/ai:workflow handoff --provider <id> --objective "<text>" [--mode context-only|new-provider-session|native-session-transfer] [--allow-unredacted] [--timeout-ms <n>]
```

Provider-specific commands (e.g. `/ai:codex:rescue`) are **not** the architecture.

## Statuses

- Workflow (terminal): `completed` · `failed` · `stopped` · `timed_out` · `cancelled`
- Workflow (transitional): `created` · `running` · `resuming` (during explicit resume: `interrupted → resuming → running → terminal`)
- Workflow (recovery-only): `interrupted` (set by startup recovery, never by the live engine)
- Step: `completed` · `skipped` · `failed` · `cancelled` · `timed_out` · `interrupted`
- Skip reasons: `capability-unavailable` · `write-not-authorized` · `provider-unavailable` ·
  `workflow-cancelled` · `timeout-budget-exhausted`

All workflow results are **advisory** — never auto-applied or auto-merged.

## Rescue

**Purpose**: hand a difficult problem to a provider for independent investigation and, only with
explicit authorization, remediation — then verify with **deterministic evidence**, not opinion.

**Steps** (canonical order): `diagnose → propose → apply → verify-execution → verify-review`

| Step | Mandatory | Access | Capability |
|------|-----------|--------|------------|
| diagnose | yes | read-only | common `delegate` |
| propose | yes | read-only | common `delegate` |
| apply | no (optional) | workspace-write | resolves a provider write capability — prefers session-coupled `session-apply`, else `apply-diff` |
| verify-execution | yes | read-only (orchestrator) | **deterministic** — runs configured/detected commands |
| verify-review | yes | read-only | common `review` (advisory only) |

- **Default read-only.** `apply` runs only when the request is authorized `--access workspace-write`
  **and** the provider actually offers a write/apply capability (resolved via discovery). Otherwise it
  is **skipped transparently** (`write-not-authorized` or `capability-unavailable`).
- **Non-idempotent writes are not auto-retried** (inherited retry policy).
- **Mandatory capability missing → fail transparently** (`PROVIDER_CAPABILITY_UNSUPPORTED`); optional
  missing → skipped. No silent emulation.
- **Partial results preserved**: a failed mandatory step stops the workflow but earlier step results
  are retained.
- **Deterministic verification** (`outputs.verification`, evidence in `outputs.verificationEvidence`):
  set purely from real command evidence by `verify-execution`; `verify-review` is advisory and cannot
  produce or upgrade the verdict. See **Deterministic verification** below.
- **Codex session coupling** (see [docs/codex-session.md](codex-session.md)): with the Codex provider,
  all steps reuse **one Codex thread** for the run (carried by an opaque `workflowRunId` the engine
  never interprets). `diagnose` creates the thread; `propose`/`apply`/`verify-review` resume it; `apply`
  (native `session-apply`) resumes with a `workspace-write` sandbox and edits files **in-session** — no
  separate `codex apply`. Reuse is capability-driven (the provider advertises `session-apply`), never
  provider-name branching in the engine; a missing/mismatched session fails with a typed
  `PROVIDER_SESSION_*`/`PROVIDER_PATCH_*` error. **A resumable Codex provider session is NOT a native
  cross-provider session transfer.**
- **Transport note**: earlier apparent "Codex latency" was actually a transport bug — the child's
  stdin was left open, so `codex exec` / `claude -p` blocked waiting for stdin/EOF. Fixed by closing
  stdin when nothing is piped. A Codex `consult` now completes in ~7s; a full read-only Codex rescue is
  fast and live-verified. Still pass a generous `--timeout-ms` for multi-step runs.

## Deterministic verification (Rescue)

> **An LLM opinion is not deterministic verification evidence.**

`verify-execution` runs real project commands and produces structured, secret-redacted evidence;
pass/fail is entirely exit-code driven. `verify-review` (advisory) interprets it but can never set or
upgrade the verdict.

**Statuses** (`outputs.verification`): `not-verified` · `partially-verified` · `verified`.

**Classification (frozen):**
- `verified` — **all** resolved commands were executed and passed (exit 0), none cancelled/timed-out.
- `not-verified` — no command ran, a required command failed, a command was cancelled, or nothing passed.
- `partially-verified` — some passed and others did not run (incomplete coverage), or a timeout after
  at least one pass.
- A required command that **fails** ⇒ `not-verified`. Applying a change with **no** command is **not**
  evidence ⇒ `not-verified`.

**Evidence** (`VerificationEvidence`): `attempted`, `commandSource`, `overallOutcome`, per-command
`{ command, workingDirectory, exitCode, outcome, stdoutSummary, stderrSummary, durationMs }`, timing.
Output is redacted and truncated; full uncontrolled output is not stored.

**Command precedence**: explicit (`--verify-command`, repeatable) → project config
(`rescueVerification.commands`) → high-confidence detection (`npm test` from a package.json test
script; `./mvnw test`; `pytest` with pyproject config) → none. **Provider-suggested commands are never
auto-executed** — they are untrusted advisory text.

**Policy**: `required` (default false), `requireAllCommandsPass` (default true), `continueAfterFailure`
(default false). `required` + no/failed commands ⇒ the `verify-execution` step fails ⇒ the workflow
fails (partial results preserved). Verification does **not** require workspace-write — read-only rescue
can still run and be `verified`.

**Security (bounded, not a sandbox)**: commands run without a shell (argv only, no interpolation of
provider text); a deny list rejects destructive commands (`rm -rf`, `git reset --hard`, `git clean -fd`,
`shutdown`, `reboot`, `format`, …) and shell metacharacters; the working directory must be inside the
workspace; output is redacted and size-limited. Process isolation remains bounded by the host
environment.

**Timeout & cancellation**: reuse the single `TaskManager` — per-command timeout, step budget, overall
workflow budget, and cancellation (before/mid command). Cancelled/timed-out verification cannot be
overwritten by a late process; "stopped waiting" is never reported as process termination.

## Handoff

**Purpose**: transfer useful working context to another provider as honestly as possible. Extraction
and **redaction happen before delivery**; only the relevant context is sent (no whole-session dump).

**Achieved modes** (the result reports the mode actually achieved):

- `context-only` — the package is built and redacted but **not delivered** (no provider invocation).
- `new-provider-session` — the redacted package is delivered to a fresh, independent provider session;
  a provider-side session reference is recorded when available.
- `native-session-transfer` — used **only** when the provider advertises a real native
  `session-import` capability. Requested explicitly but unavailable → `PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED`
  (no false claim).

**context copying ≠ true session transfer.** The layer never labels a context copy as a session
transfer.

- **Redaction** always applies at the package boundary. If a native transfer's runtime cannot guarantee
  redaction, it requires `--allow-unredacted`; without it, `auto` falls back to `new-provider-session`
  and an explicit `native-session-transfer` request fails truthfully.
- **Preserved context** (where applicable): objective, relevant decisions, files/diff references,
  test/failure context, verified prior findings. **Secrets are never transferred.**
- **Execution identity / independence** is preserved and reported truthfully in `metadata.execution`.
- **Provider-specific enrichment** (deferred): a Codex adapter could use `codex app-server` thread
  import/resume (reading the Claude session JSONL, restricted to `~/.claude/projects`) to make a Codex
  handoff a *seeded, resumable* `new-provider-session` — still not `native-session-transfer`.

## Cancellation & timeout

- **Single lifecycle authority**: `TaskManager`. The workflow tracks the active step's task id and, on
  abort, calls `TaskManager.cancel(activeStepTaskId)` — no second cancellation system.
- **Provider supports cancel** → the step is `cancelled`; **no subsequent step starts**.
- **Provider does not support cancel** → the workflow **stops waiting** and reports the truthful
  outcome; the active provider task keeps running until it finishes on its own.
- **`workflow stopped waiting` ≠ `provider process terminated`** — the orchestrator never claims process
  termination it cannot confirm.
- **Timeout budget**: an overall deadline bounds the workflow; each step gets the remaining budget.
  Exhausting the budget before a step → `skipped: timeout-budget-exhausted` (workflow `timed_out`); a
  per-step timeout → step `timed_out` (workflow `timed_out`).
- **Late completion never overwrites** a `cancelled`/`timed_out` terminal result.

## Durable persistence & recovery

With `taskStore.type = sqlite`, workflow runs are persisted durably (see
[docs/task-persistence.md](task-persistence.md)). The run is created `running`; the current step
is flushed `running` **before** its external execution begins and folded to its settled status as
it completes; verification evidence and opaque provider-session metadata are captured; the terminal
status is written at the end. One atomic row per run ⇒ a crash never yields contradictory records.

On host restart, unfinished runs/steps become **`interrupted`** (`host-restarted`, or
`write-outcome-unknown` for an in-flight `apply`). Completed steps and evidence are preserved;
**execution is not automatically resumed**. After recovery, two explicit options are available.

### Resume vs retry

| | Retry | Resume |
|---|---|---|
| Run identity | New `workflowRunId` | Same `workflowRunId` |
| Start from | First step (`diagnose`) | Next safe step after completed ones |
| Completed steps | Re-executed | Preserved; outputs carried forward |
| Write authorization | Must be re-supplied explicitly | Must be re-supplied explicitly |
| When suitable | Definition changed; write outcome unknown; clean slate preferred | Safe interrupted step; definition unchanged; write steps completed/skipped |

`/ai:workflow retry <runId>` creates a new linked run from `diagnose` (`retryOf`, `attempt+1`).

`/ai:workflow resume <runId>` continues the same run from the next safe step. Resume is always
explicit — it is never triggered automatically at startup. See
**[docs/workflow-resume.md](workflow-resume.md)** for the full resume reference, including
resume assessment, step policies, write-outcome resolution, leases, and the live runbook.

This is fully additive: with the default in-memory store the engine behaves exactly as before.

## Provider matrix

Legend: **impl** = implemented · **det** = deterministically tested (FakeProvider/mocks) ·
**live** = verified against the real provider · **n/a** = unavailable here.

| Provider | Rescue (read-only) | Rescue apply | Handoff achieved mode | Cancellation |
|----------|--------------------|--------------|-----------------------|--------------|
| claude | impl · det · live | n/a (no write capability → skipped, `capability-unavailable`) | `new-provider-session` (impl · det · live) | provider-level unsupported (AbortSignal only) |
| codex | impl · det · live (~7s/step) | native `apply-diff` (impl · det; live only in a disposable git repo) | `new-provider-session` (impl · det) | provider-level unsupported (AbortSignal only) |
| glm | impl · det (needs `GLM_API_KEY`) | n/a | `new-provider-session` when configured | provider-level unsupported |
| fake | det (transparent failure — no `delegate`) | det (skip) | det (all modes) | det (supported + unsupported) |

`native-session-transfer` is not achievable with any current real provider (none advertise a native
session-import capability); it is deterministically tested via a synthetic provider only.
