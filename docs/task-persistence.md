# Durable Task Persistence & Recovery (V1)

> **Durable persistence does not mean automatic workflow continuation.**
> **After a host restart, unfinished work is classified `interrupted` and requires explicit retry.**

The orchestrator can persist task and workflow-run metadata, step results, verification
evidence, and terminal state so they survive host restarts. The goal is durable
**observability and safe recovery** — never transparent mid-workflow continuation.

## Durable vs in-memory mode

Configured under `taskStore`:

```
taskStore.type                         = memory | sqlite   (default: memory)
taskStore.sqlite.path                  = <absolute path>   (required when type=sqlite)
taskStore.retention.maxCompletedAgeDays = 30
taskStore.retention.maxRecords          = 10000
```

- **memory** — the default for tests and lightweight/one-shot CLI execution. Nothing survives
  process exit.
- **sqlite** — durable across restarts, for a long-lived host. Uses
  [`better-sqlite3`](https://github.com/WiseLibs/better-sqlite3) (synchronous, transactional,
  crash-consistent, no external service). The path must be **absolute** and must not contain
  `..`; the parent directory is created if missing. An unwritable path or a schema newer than
  this build fails fast with `INVALID_CONFIGURATION`.

The store lives behind the `TaskStore` / `WorkflowRunStore` abstractions; the durable SQLite
adapter is additive and the in-memory store remains available. **The `TaskManager` remains the
only lifecycle authority** — there is no second task manager, retry engine, timeout engine, or
cancellation model.

## What is persisted, and when

A **workflow run** is stored as one atomic row (queryable columns + a redacted JSON blob that
holds its steps, outputs, verification evidence, and opaque provider-session metadata). One row
per run means every run/step/output transition is a **single atomic write** — a crash can never
leave contradictory durable records (e.g. `workflow=completed` while `step=running`).

Persisted at meaningful lifecycle transitions:

- run created / started; the **current step is flushed `running` before its external execution
  begins**; each step is folded to its settled status (`completed`/`skipped`/`failed`/…) as it
  finishes; run completed/failed/cancelled/timed_out.
- verification evidence after the deterministic verification step;
- provider session reference after creation/resume (stored **opaquely**);
- retry lineage.

Tasks are persisted the same way (write-through from the `TaskManager` on each transition) so
`/ai:task list` / `inspect` work across restarts.

## `interrupted` — exact semantics

`interrupted` means **execution stopped being observable because the host lifecycle ended before
a durable terminal result was recorded.** It is a recovery-only classification: the live engine
and task manager never emit it. It is distinct from and never conflated with `cancelled`,
`failed`, or `timed_out`.

On startup the host runs recovery **before** the engine/task manager touch the store:

```
run    running  → interrupted   (reason: host-restarted)
step   running  → interrupted   (reason: host-restarted, or write-outcome-unknown for a write step)
task   running/queued/… → interrupted (reason: host-restarted)
```

Recovery **preserves** completed steps, outputs, verification evidence, provider session
metadata, timestamps, and the last known current step. It **does not** resume execution,
reconnect to, or kill any old process, and it does not infer that an underlying subprocess is
still running. It is **idempotent**: a second restart recovers nothing new and duplicates
nothing. Terminal runs are left untouched.

### Write-outcome uncertainty

If a restart happens during a write step (`apply`), the system genuinely cannot know whether the
write did not start, partially completed, or fully completed. That step is marked `interrupted`
with reason **`write-outcome-unknown`**. The workflow is **not** auto-retried, no stored patch is
auto-applied, and no rollback is claimed. An explicit retry starts from the beginning and
re-diagnoses repository state.

### Verification-evidence recovery

Previously completed command evidence is preserved. Interrupted verification is never converted
to `verified`; the persisted verdict is not upgraded during recovery.

## Explicit retry or resume

After recovery, two explicit paths are available for interrupted runs.

### Retry

```
/ai:workflow retry <workflowRunId> [--access <mode>]
```

Retry is allowed for `interrupted` or terminal runs (in-flight `created`/`running` runs are
rejected). It:

- creates a **new** `workflowRunId`, leaving the original run unchanged and queryable;
- sets `retryOfWorkflowRunId = <original>` and `attempt = <original>+1`;
- reuses the original **validated** workflow input and **re-runs from the first step**;
- does **not** inherit stale write authorization — write access defaults to read-only and must
  be re-supplied with `--access workspace-write`;
- does **not** silently reuse provider session metadata (a fresh run, fresh session).

### Explicit mid-workflow resume

```
/ai:workflow resume-plan <workflowRunId>
/ai:workflow resume <workflowRunId> [--access <mode>]
/ai:workflow resolve-interruption <workflowRunId> --write-outcome applied|not-applied|unknown [--evidence <text>]...
```

Resume continues the **same** run (`workflowRunId` unchanged) from the next safe step, preserving
completed step outputs. Resume is always explicit — host startup never automatically continues
execution. Write authorization must be re-supplied; it is never inherited from the prior run.

See **[docs/workflow-resume.md](workflow-resume.md)** for the full resume reference, including
resumability assessment, step policies, write-outcome resolution, execution leases, and the
v1→v2 schema migration details.

## Provider session metadata

Persisted **opaquely** (e.g. `providerSessionRef`, `sessionMode`) for diagnosis only. The
persistence layer never interprets Codex thread ids, Claude session refs, or GLM protocol
fields. **V1 does not automatically resume a Codex thread after restart** — the session may be
stale, the workspace may have changed, a prior write may have partially completed, and
authorization must be renewed. Stored session metadata is never labelled a recovered active
session.

## Redaction at rest

Persisted data is long-lived, so **redaction is applied before the database write** (not only on
read-back): secrets and secret-named fields are replaced with `«redacted:*»` placeholders,
command output is redacted and truncated, and API keys / tokens / raw environment values never
reach disk. Operational note: the local SQLite file is plaintext-on-disk storage — protect it
with filesystem permissions like any other local state.

## Retention

A small V1 policy targets **terminal historical** runs:

```
maxCompletedAgeDays (default 30)   — delete terminal runs older than N days
maxRecords          (default 10000) — cap total records, deleting oldest terminal runs first
```

Never deletes running/created/interrupted records or a run referenced by an active retry
lineage. Cleanup is explicit (`/ai:task cleanup`); there is no elaborate scheduler in V1.

## Schema migrations

The schema is versioned in a `schema_meta` table (current: **2**). A fresh database is
initialized transactionally; a database whose version is **newer** than this build refuses to
open (fails safely, never drops data). Each version adds incremental, transactional migration
steps.

### Schema v2 (Safe Mid-Workflow Resume V1)

v2 adds queryable execution-lease columns and a resume-attempt counter to `workflow_runs`:

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| `lease_owner` | `TEXT` | `NULL` | Current lease owner id (null when no lease held) |
| `lease_expires_at` | `TEXT` | `NULL` | ISO-8601 expiry timestamp (null when no lease held) |
| `resume_attempt` | `INTEGER` | `0` | Number of resume attempts (queryable) |

An index `idx_runs_lease` is added on `lease_owner`.

The full lease object, resume history, resume assessment, workspace fingerprint, verification
attempt history, and all other resume fields live in the `data` JSON blob (source of truth for
the full run object). The dedicated columns make lease acquisition a single atomic conditional
`UPDATE` and make resume-attempt counts queryable without parsing JSON.

**Resume fields in the `data` blob (v2 additions):**

| Field | Type | Purpose |
|-------|------|---------|
| `workflowDefinitionVersion` | `number?` | Workflow definition version at run start |
| `workflowDefinitionFingerprint` | `string?` | SHA-256 over resume-relevant structure of the definition |
| `resumeAttempt` | `number?` | Number of successful resume operations on this run |
| `lastResumedAt` | `string?` | ISO-8601 timestamp of most recent resume |
| `resumeHistory` | `ResumeHistoryEntry[]?` | Ordered history of each resume (attempt, step, owner, timestamp) |
| `resumeAssessment` | `ResumeAssessment?` | Most recent deterministic resume assessment |
| `workspaceFingerprint` | `WorkspaceFingerprint?` | Git HEAD + dirty flag at run start |
| `lease` | `RunLease?` | Full lease object (ownerId, acquiredAt, heartbeatAt, expiresAt) |
| `verificationAttempts` | `unknown[]?` | Prior verification evidence archives (never merged with current) |
| `activeVerificationAttempt` | `number?` | Index of the active verification attempt |
| `resolution` | `WriteResolution?` | Operator-supplied write-outcome resolution |

### v1 → v2 Migration Guarantees

- Transactional: the entire migration runs inside a single SQLite transaction.
- Non-destructive: only `ALTER TABLE ... ADD COLUMN` statements; no rows are dropped or modified.
- Existing rows are fully preserved; new columns are `NULL` or `DEFAULT 0`.
- Idempotent for fresh databases: a new database is initialized directly at v2.
- Downgrade protection: a v2 database will not be opened by a v1 build (version check fails
  safely, no data is read or written).

## Inspection surface

```
/ai:workflow list [--status <s>] [--workflow <id>]
/ai:workflow inspect <workflowRunId>
/ai:workflow retry <workflowRunId> [--access <mode>]
/ai:workflow resume-plan <workflowRunId>
/ai:workflow resume <workflowRunId> [--access <mode>]
/ai:workflow resolve-interruption <workflowRunId> --write-outcome applied|not-applied|unknown [--evidence <text>]...
/ai:task list
/ai:task inspect <taskId>
/ai:task cleanup
```

Views expose status, interruption reason, current/last step, attempt, retry lineage, resume
assessment (`resumeFromStepId`, `requiresWriteAuthorization`, `reasonCode`), resume attempt
counter, lease info, timestamps, verification verdict, and (safe/opaque) provider session
metadata. SQLite implementation details are not exposed.

## Operational limitations (V1)

- No **automatic** mid-workflow resume. Explicit resume is available (`/ai:workflow resume`);
  startup never triggers it. No automatic reattachment to old provider processes.
- Retry re-runs from the first step; explicit resume continues from the next safe step.
- Local single-file SQLite only — no distributed execution, remote databases, or queue workers.
- Resume uses a single-host execution lease (60s duration / 20s heartbeat). The lease prevents
  double-resume on one host but does not support concurrent multi-worker execution.
- Provider session reuse is not implemented in V1 (always a new session on resume).
