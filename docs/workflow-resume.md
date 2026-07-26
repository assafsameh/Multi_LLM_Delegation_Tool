# Safe Mid-Workflow Resume (V1)

This document covers explicit, safe, policy-driven mid-workflow resume for durably-persisted
workflow runs after a host restart. Resume continues the *same* interrupted run from the next
safe step, without ever auto-resuming at startup and without re-running non-idempotent writes.

## Resume vs Retry

| | Retry | Resume |
|---|---|---|
| Run identity | New `workflowRunId` | Same `workflowRunId` |
| Tracking | `retryOfWorkflowRunId`, `attempt+1` | `resumeAttempt+1`, `resumeHistory` entry |
| Start from | First step (always) | Next safe step (skipping preserved completed steps) |
| Write authorization | Must be re-supplied explicitly | Must be re-supplied explicitly (never inherited) |
| Completed steps | Re-executed | Preserved (outputs carried forward) |
| When to use | Definition changed; write outcome unknown; operator prefers clean slate | Interrupted at a safe step; definition unchanged; write steps either completed or skipped |

**Resume is explicit; host startup never automatically continues workflow execution.**

Retry and resume coexist independently. Neither modifies the other's semantics.

## Resumability Assessment

Before resuming, the system computes a deterministic `ResumeAssessment` over the persisted run
and the current workflow definition. The assessment is pure: it never consults a provider or
performs I/O.

### Assessment Statuses

- `resumable` — the interrupted step is safe to restart; the definition is unchanged.
- `requires-review` — human review is required before the run can proceed (e.g. unknown write
  outcome or manual-review step policy).
- `not-resumable` — the run cannot be resumed (terminal, already active, definition changed, etc.).

### Reason Codes

| Code | Status | Meaning |
|------|--------|---------|
| `SAFE_NEXT_STEP` | resumable | Resume from a not-yet-started step after all completed steps |
| `INTERRUPTED_READ_ONLY_STEP` | resumable | Resume from an interrupted read-only step |
| `INTERRUPTED_IDEMPOTENT_STEP` | resumable | Resume from an interrupted idempotent step |
| `INTERRUPTED_VERIFICATION_STEP` | resumable | Resume from an interrupted verification step (always idempotent) |
| `WRITE_OUTCOME_UNKNOWN` | requires-review | An interrupted write step has an unknown outcome |
| `STEP_NOT_RESUMABLE` | requires-review or not-resumable | Step policy is `manual-review` or `never-resume` |
| `WORKFLOW_DEFINITION_CHANGED` | not-resumable | The definition fingerprint does not match the run's persisted fingerprint |
| `WORKFLOW_VERSION_UNAVAILABLE` | not-resumable | No fingerprint was captured at run start (pre-v2 schema run) |
| `INPUT_UNAVAILABLE` | not-resumable | The persisted objective is missing or blank |
| `PERSISTED_STATE_INCONSISTENT` | not-resumable | Persisted step order is not a prefix of the current definition's step order |
| `TERMINAL_RUN` | not-resumable | Run is already in a terminal status |
| `ALREADY_ACTIVE` | not-resumable | Run is `created`, `running`, or `resuming` |
| `AUTHORIZATION_REQUIRED` | not-resumable | (reserved) |
| `PROVIDER_SESSION_STALE` | not-resumable | (reserved for future session-reuse validation) |

## Safe/Unsafe Step Categories and the Rescue Policy Matrix

Each workflow step carries a `WorkflowStepResumePolicy`:

| Field | Values | Meaning |
|---|---|---|
| `resumability` | `restartable` \| `manual-review` \| `never-resume` | Whether the step can be re-run automatically |
| `idempotency` | `idempotent` \| `non-idempotent` \| `unknown` | Whether re-running has the same effect |
| `writeBehavior` | `read-only` \| `workspace-write` \| `external-side-effect` | Whether the step modifies state |

Conservative defaults (applied when no explicit policy is declared):

| Condition | resumability | idempotency | writeBehavior |
|---|---|---|---|
| `kind === 'verification'` | `restartable` | `idempotent` | `read-only` |
| `accessMode === 'workspace-write'` | `manual-review` | `non-idempotent` | `workspace-write` |
| All other steps | `restartable` | `unknown` | `read-only` |

### Rescue Step Policy Matrix

| Step | resumability | idempotency | writeBehavior | Can auto-resume? |
|------|--------------|-------------|---------------|-----------------|
| `diagnose` | `restartable` | `idempotent` | `read-only` | Yes |
| `propose` | `restartable` | `idempotent` | `read-only` | Yes |
| `apply` | `manual-review` | `non-idempotent` | `workspace-write` | No — requires `resolve-interruption` or retry |
| `verify-execution` | `restartable` | `idempotent` | `read-only` | Yes (deterministic; fresh evidence) |
| `verify-review` | `restartable` | `idempotent` | `read-only` | Yes |

## Interrupted-Write Handling and `resolve-interruption`

**An interrupted non-idempotent write is not automatically resumable.**

When a host restart occurs during the `apply` step, the system cannot know whether the write
partially completed, fully completed, or did not start. The step is marked `interrupted` with
reason `write-outcome-unknown`. The run's assessment becomes `requires-review /
WRITE_OUTCOME_UNKNOWN`, blocking automatic resume.

To unblock, an operator must inspect the workspace and supply a resolution:

```
/ai:workflow resolve-interruption <runId> --write-outcome <applied|not-applied|unknown> [--evidence <text>]...
```

| Outcome | Step result | Run status | Next action |
|---------|-------------|------------|-------------|
| `applied` | `completed` (requires evidence) | `interrupted` (now resumable from next step) | `resume` |
| `not-applied` | `skipped` | `interrupted` (now resumable from next step) | `resume` |
| `unknown` | unchanged | unchanged (still `requires-review`) | Inspect workspace further |

Evidence is required for `applied` and `not-applied` outcomes. Resolution is audited: the
`resolution` field on the run records the outcome, evidence, operator id, and timestamp.
Resolution is narrow and auditable — it only acts on the single step carrying
`write-outcome-unknown`.

## Workflow-Definition Fingerprinting

**Completed durable steps are reused only when the workflow definition remains compatible.**

At run start, the engine computes a SHA-256 fingerprint over the resume-relevant structure of
the workflow definition:
- The workflow `id` and `version`.
- For each step: `id`, `kind`, `capabilityType`, `capabilityId`, `accessMode`, `optional`, and
  the resolved `WorkflowStepResumePolicy`.

Non-structural fields (like `description`, `prepare`/`interpret` closures) are excluded.

The fingerprint is stored as `workflowDefinitionFingerprint` on the run. Before resume, the
current definition's fingerprint is compared to the persisted one. A mismatch produces
`not-resumable / WORKFLOW_DEFINITION_CHANGED`. To resume after a definition change, use retry.

## Workspace Fingerprinting

The system captures a lightweight workspace fingerprint (`WorkspaceFingerprint`) at run start:

```ts
{ available: boolean; gitHead?: string; gitDirty?: boolean; capturedAt: string }
```

V1 uses git HEAD + dirty flag only (no file-manifest hash). The fingerprint is stored on the
run and surfaced in `inspect` output. In V1, workspace change detection is advisory (displayed
in the assessment but not enforced as a hard blocker at `resume` time). A changed workspace
before a write step routes through the `requires-review` / write authorization path.

## Fresh Authorization Requirements

Authorization is **never inherited** from a prior run. Each resume requires fresh, explicit
authorization:

- `RESUME_AUTHORIZATION_REQUIRED` is thrown when a remaining step requires `workspace-write` and
  the `resume` call does not supply `--access workspace-write`.
- This applies regardless of whether the original run was authorized for writes.
- Old authorization is not cached, inherited, or inferred from persisted metadata.

```
/ai:workflow resume <runId> --access workspace-write
```

## Provider Session Strategy

In V1, the provider session strategy is always `new-session`. A resumed run starts a fresh
provider session — it does not reuse the session from the interrupted run.

The `WorkflowResumePlan.providerSessionStrategy` field is always `new-session` in V1. A strict
reuse contract (reusing a prior session only when it is provably safe and the provider supports
it) is described here but is **UNIMPLEMENTED in V1**. The `providerSessionReuseAllowed` field
on `ResumeAssessment` is always `false`.

## Deterministic Verification Restart

When resume restarts a `verify-execution` step, the verification is run fresh:

- Prior verification evidence (if any) is archived to `verificationAttempts` before the new run.
- Fresh evidence is collected and stored as the authoritative `verificationEvidence`.
- Prior and new evidence are **never merged** — the authoritative evidence is always the most
  recent complete run.
- The `activeVerificationAttempt` counter tracks which attempt is current.

This ensures the verification result reflects the state of the workspace at resume time, not
at the time of the original interrupted run.

## Execution Leases (Single-Host Guard)

To prevent accidental double-resume (e.g. two operators running `resume` simultaneously on the
same run), the system uses an execution lease:

- Duration: **60 seconds** (configurable via `LeaseManager`).
- Heartbeat interval: **20 seconds** (renewed between steps during execution).
- Acquisition is **atomic**: a single conditional SQLite `UPDATE` changes status from
  `interrupted` to `resuming` while setting `lease_owner` and `lease_expires_at`, succeeding
  only if no live lease exists.
- A stale lease (expired, owner crashed) is reclaimed by the next `acquire` call.
- On normal completion, the lease is cleared. On crash, it expires after 60 seconds.

The lease is a **single-host guard only** — it prevents double-resume on one host. It is not a
distributed queue and does not support concurrent multi-worker execution in V1.

If lease acquisition fails, `resume` throws `WORKFLOW_ALREADY_ACTIVE`.

## Manual Write-Outcome Resolution

See the [Interrupted-Write Handling](#interrupted-write-handling-and-resolve-interruption)
section above and the
[`resolve-interruption` command reference](#cli-command-reference) below.

## Schema v1 → v2 Migration

The durable schema was bumped from v1 to v2 to support resume metadata and execution leases.

**Changes in v2:**
- `workflow_runs` gains three new columns:
  - `lease_owner TEXT` — the current lease owner id (null when no lease is held).
  - `lease_expires_at TEXT` — ISO-8601 expiry timestamp (null when no lease is held).
  - `resume_attempt INTEGER NOT NULL DEFAULT 0` — the number of resume attempts (queryable).
- `idx_runs_lease` index added on `lease_owner`.
- The full lease object, resume history, resume assessment, workspace fingerprint, and all
  other resume fields continue to live in the `data` JSON blob (source of truth for the full
  run object).

**Migration guarantees:**
- The migration is transactional (SQLite `BEGIN`/`COMMIT`).
- Existing rows are fully preserved; only new columns are added (all nullable or defaulted).
- A fresh database initializes directly at v2.
- A database whose schema version is newer than this build refuses to open, failing safely
  without data loss.

## Enabling Durable Persistence (`AI_ORCH_DB`)

Workflow recovery and resume require durable persistence that survives a host restart. The
`ai-orch` CLI uses **in-memory** persistence by default — nothing is written to disk and no
run survives the process exiting. To enable durable SQLite persistence, set `AI_ORCH_DB` to an
**absolute** database path before invoking the CLI:

```bash
export AI_ORCH_DB=/absolute/path/to/orchestrator.db
ai-orch workflow rescue --provider codex --prompt "..."
# ...later, in a new process on the same DB:
ai-orch workflow inspect <runId>
ai-orch workflow resume <runId>
```

- When `AI_ORCH_DB` is **unset**, the CLI keeps its in-memory default (unchanged behavior);
  `list`/`inspect`/`resume`/`resolve-interruption` have no durable runs to act on.
- When `AI_ORCH_DB` is set, the SQLite file (and its WAL sidecars) is created on first use, the
  schema is migrated to the current version, and the connection is closed cleanly on exit.
- All `ai-orch` invocations that must see the same runs (the crashing run, the post-restart
  recovery, and the explicit `resume`) must share the same `AI_ORCH_DB` value.
- Recovery still never auto-resumes: a fresh invocation only reclassifies unfinished runs as
  `interrupted` and derives their assessment.

## CLI Command Reference

```
/ai:workflow resume-plan <workflowRunId>
    Inspect the deterministic resume assessment and plan without executing.
    Returns { assessment, plan? } — plan is only present when status is 'resumable'.

/ai:workflow resume <workflowRunId> [--access read-only|workspace-write]
    Explicitly resume an interrupted run from the next safe step.
    Requires fresh write authorization if any remaining step needs workspace-write.
    Never called automatically at startup.

/ai:workflow resolve-interruption <workflowRunId>
    --write-outcome applied|not-applied|unknown
    [--evidence <text>]...
    Manually resolve the outcome of an interrupted write step.
    Evidence is required for 'applied' and 'not-applied' outcomes.
```

## Known Limitations (V1)

- **No provider-session reuse.** The provider session strategy is always `new-session`. Session
  reuse (when safe and provider-supported) is not implemented in V1.
- **Single-host lease guard only.** The lease prevents double-resume on one host but does not
  support concurrent workers or distributed execution.
- **Workspace fingerprint is git HEAD + dirty only.** No file-manifest hash. Changes to
  individual files between crash and resume are not detected unless git HEAD changes.
- **Workspace fingerprint is advisory only in V1.** A changed workspace is surfaced in the
  assessment and inspect output, but is not enforced as a hard blocker at `resume` time (the
  write authorization path provides the enforcement for write steps).

---

## Live Runbook (Gated Manual Procedure)

> **WARNING: This runbook requires `INTEGRATION=1 LIVE_LLM=1` environment variables, a real
> LLM provider (uses quota), a disposable git repository, and a temporary SQLite database.
> It is NOT run in credential-free CI and cannot be executed automatically.**

The following scenarios verify the resume feature end-to-end against a real provider with a
simulated host crash (kill/restart). They are intended for human operators with access to
live credentials, NOT for automated CI pipelines.

### Prerequisites

```bash
# A disposable git repo to avoid polluting real projects
mkdir /tmp/resume-test-repo && cd /tmp/resume-test-repo && git init && git commit --allow-empty -m "init"

# A temporary SQLite DB. AI_ORCH_DB is REQUIRED — it is how the ai-orch CLI enables durable
# persistence; without it the CLI is in-memory and nothing survives the kill/restart.
export AI_ORCH_DB=/tmp/resume-test-$(date +%s).db

# A real provider must be available (codex or claude)
export PROVIDER=codex   # or: claude
```

### Scenario 1: Safe Verification Resume (INTEGRATION=1 LIVE_LLM=1 required)

**Setup:** Run a rescue workflow and kill the host process mid-verification.

```bash
# Start the host and run rescue; kill after verify-execution starts
npx ai-orch workflow rescue --provider $PROVIDER --prompt "test scenario 1" --timeout-ms 120000 &
HOST_PID=$!
# (watch logs for "verify-execution" step starting, then kill)
kill $HOST_PID
```

**Verify interrupted state:**

```bash
npx ai-orch workflow inspect $RUN_ID
# Expected: status = "interrupted", resumeAssessment.status = "resumable",
# resumeAssessment.resumeFromStepId = "verify-execution"
```

**Resume:**

```bash
npx ai-orch workflow resume $RUN_ID
# Expected: same workflowRunId, status = "completed", resumeAttempt = 1
# verify-execution re-ran with fresh evidence, apply not re-run
```

### Scenario 2: Unsafe Apply Interruption (INTEGRATION=1 LIVE_LLM=1 required)

**Setup:** Run rescue with `--access workspace-write` and kill during `apply`.

```bash
npx ai-orch workflow rescue --provider $PROVIDER --prompt "test scenario 2" --access workspace-write &
# kill after apply step starts
kill $HOST_PID
```

**Verify blocked state:**

```bash
npx ai-orch workflow inspect $RUN_ID
# Expected: status = "interrupted", resumeAssessment.status = "requires-review",
# resumeAssessment.reasonCode = "WRITE_OUTCOME_UNKNOWN"
```

**Attempt resume (should fail):**

```bash
npx ai-orch workflow resume $RUN_ID
# Expected: { ok: false, error: { code: "WORKFLOW_REQUIRES_REVIEW" } }
```

**Resolve and resume:**

```bash
# Inspect the workspace (e.g. git diff HEAD) to determine if the write completed
npx ai-orch workflow resolve-interruption $RUN_ID \
  --write-outcome applied \
  --evidence "git diff shows the expected change applied"

npx ai-orch workflow resume $RUN_ID --access workspace-write
# Expected: completed, apply not re-run (already marked completed by resolution)
```

### Scenario 3: Lease Protection (INTEGRATION=1 LIVE_LLM=1 required)

**Setup:** Verify that a concurrent resume attempt is rejected.

```bash
# Seed an interrupted run (from scenario 1 or 2)
# Then hold the lease with a fake owner directly via SQLite:
sqlite3 $AI_ORCH_DB "UPDATE workflow_runs SET status='interrupted', lease_owner='fake-owner', lease_expires_at=datetime('now', '+60 seconds') WHERE workflow_run_id='$RUN_ID'"

# Attempt resume:
npx ai-orch workflow resume $RUN_ID
# Expected: { ok: false, error: { code: "WORKFLOW_ALREADY_ACTIVE" } }

# After the lease expires (wait 60s) or clear it:
sqlite3 $AI_ORCH_DB "UPDATE workflow_runs SET status='interrupted', lease_owner=NULL, lease_expires_at=NULL WHERE workflow_run_id='$RUN_ID'"
npx ai-orch workflow resume $RUN_ID
# Expected: resumption succeeds
```

---

*This runbook is a GATED MANUAL procedure and is NOT run in credential-free CI.*
