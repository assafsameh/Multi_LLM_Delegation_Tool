# Safe Mid-Workflow Resume V1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add explicit, safe, policy-driven mid-workflow resume for durably-persisted workflow runs after a host restart — continuing the *same* interrupted run from the next safe step — without ever auto-resuming at startup and without re-running non-idempotent writes.

**Architecture:** A new deterministic *resume-planning layer* (`src/core/workflows/resume/`) sits beside the existing `WorkflowEngine`. It reads persisted `PersistedWorkflowRun` state + the `WorkflowDefinition` and produces a `ResumeAssessment` and `WorkflowResumePlan`; the engine gains a *resume mode* that re-enters an existing run from a given step with preserved context. A durable SQLite *execution lease* (added to `workflow_runs`, atomic conditional `UPDATE`) prevents accidental double-resume. Retry (new linked run from start) is untouched. Single logical host at a time; the lease is the double-execution guard, not a distributed queue.

**Tech Stack:** TypeScript (ESM, `verbatimModuleSyntax`), Node 20, `better-sqlite3` (synchronous), `zod`, `vitest`, `dependency-cruiser` (core must stay host-independent), `node:crypto` for fingerprints.

**Decisions (confirmed with user):**
- Lease scope = **single-host + lease guard** (atomic double-resume prevention; heartbeat renewal + stale reclaim tested; no concurrent multi-worker execution).
- Live tests (§24) = **deterministic + real-SQLite simulated-crash integration**, with live Codex kill/restart captured as a **gated (`INTEGRATION`/`LIVE_LLM`) manual runbook** in docs (not runnable credential-free).

**Semver:** additive feature + new persisted schema (v1→v2) + new exposed workflow status (`resuming`) ⇒ **minor bump `0.2.0` → `0.3.0`** (done in the final docs commit).

**Baseline (verified before starting):** `npm test` = **403 passed (76 files)**, `tsc` clean, working tree clean. Every task below must keep all prior tests green.

---

## Conventions (read once, apply everywhere)

- **ESM imports use `.js` suffixes** even for `.ts` files (e.g. `import { X } from './resume-types.js'`).
- **Optional properties** are added conditionally with spread to satisfy `exactOptionalPropertyTypes`-style discipline the repo uses: `...(x !== undefined ? { x } : {})`.
- **Errors** are always `OrchestratorError(code, message, details?)`; codes must be registered in `error-codes.ts` first or `tsc` fails.
- **Timestamps** use `isoAt(epochMs?)` from `src/core/persistence/serialization.ts`.
- **Core independence:** nothing under `src/core/**` may import from `src/persistence/**`, `src/hosts/**`, `src/cli/**`, or `src/providers/**`. The resume layer lives in `src/core/workflows/resume/**` and depends only on other core modules. `npm run lint:boundaries` must stay at 0 violations.
- **Tests** live under `tests/unit/**` (deterministic) and reuse `tests/support/run-fixtures.ts` (`makeRun`, `makeStep`) and `tests/support/capable-provider.ts` (`CapableProvider`).
- **TDD loop per task:** write failing test → run it (see it fail for the right reason) → minimal implementation → run it (green) → run full `npm test` → commit.

---

## File Structure (created / modified)

**Created:**
- `src/core/workflows/resume/resume-types.ts` — all resume value types (assessment, plan, reason codes, lease, history, workspace fingerprint, step-policy re-exports).
- `src/core/workflows/resume/step-resume-policy.ts` — step resume-policy defaults + resolver (`resolveStepResumePolicy`).
- `src/core/workflows/resume/workflow-fingerprint.ts` — `computeWorkflowFingerprint(def)`.
- `src/core/workflows/resume/workspace-fingerprint.ts` — `computeWorkspaceFingerprint`, `compareWorkspaceFingerprint`.
- `src/core/workflows/resume/resume-assessment.ts` — `assessResume(run, def, opts)` (pure, deterministic).
- `src/core/workflows/resume/resume-planner.ts` — `buildResumePlan(run, def, assessment)`.
- `src/core/workflows/resume/resolve-interruption.ts` — `resolveInterruptedWrite(run, def, resolution)` (manual write-outcome resolution, pure).
- `src/core/persistence/lease.ts` — lease constants + `LeaseManager` (thin, over `WorkflowRunStore` lease methods).
- `src/cli/resume-commands.ts` — `runResumePlanCommand`, `runResumeCommand`, `runResolveInterruptionCommand`.
- `tests/unit/step-resume-policy.test.ts`, `tests/unit/workflow-fingerprint.test.ts`, `tests/unit/workspace-fingerprint.test.ts`, `tests/unit/resume-assessment.test.ts`, `tests/unit/resume-planner.test.ts`, `tests/unit/resume-lease.test.ts`, `tests/unit/resume-execution.test.ts`, `tests/unit/resolve-interruption.test.ts`, `tests/unit/cli-resume-command.test.ts`, `tests/unit/sqlite-migration-v2.test.ts`, `tests/unit/resume-restart.integration.test.ts`.
- `tests/support/fixtures/schema-v1.db` — real schema-version-1 SQLite fixture (generated by a test helper; see Task 6.4).
- `docs/workflow-resume.md` — new resume documentation + live runbook.

**Modified:**
- `src/core/workflows/workflow.ts` — step resume-policy fields on `WorkflowStep`; `version` on `WorkflowDefinition`; `resuming` in `WorkflowStatus` + `WORKFLOW_STATUSES`.
- `src/core/persistence/records.ts` — `resuming` in `RunStatus`; new persisted fields on `PersistedWorkflowRun`; keep `TERMINAL_RUN_STATUSES` unchanged.
- `src/core/persistence/workflow-run-store.ts` — lease methods on `WorkflowRunStore` + in-memory impl.
- `src/core/errors/error-codes.ts` — new resume error codes.
- `src/core/workflows/run-persister.ts` — resume-mode constructor + resume bookkeeping + verification-attempt history.
- `src/core/workflows/workflow-engine.ts` — persist definition fingerprint/version; resume execution path; lease heartbeat.
- `src/core/workflows/definitions/rescue.ts` — per-step resume policies + `version`.
- `src/persistence/sqlite/migrations.ts` — `SCHEMA_VERSION = 2` + transactional V1→V2 migration.
- `src/persistence/sqlite/sqlite-workflow-run-store.ts` — persist/read new columns; atomic lease methods.
- `src/cli/persistence-commands.ts` — expand `runView` (resume assessment, lease, fingerprint, resume attempt).
- `src/hosts/claude-code/claude-code-host.ts` — wire `resume-plan`/`resume`/`resolve-interruption`; per-host `leaseOwnerId`; recovery derives assessment; help text + safety notes.
- `README.md`, `docs/workflows.md`, `docs/task-persistence.md`, `specs/001-multi-llm-orchestrator/*` capability-matrix, `package.json` (version).

---

## Commit Group 1 — `feat(core): add deterministic workflow resume assessment`

Pure, host-independent core. No persistence/engine wiring yet.

### Task 1.1: Step resume-policy types on the workflow model

**Files:**
- Modify: `src/core/workflows/workflow.ts`
- Test: `tests/unit/step-resume-policy.test.ts`

- [ ] **Step 1: Add the policy types + step/definition fields.** In `src/core/workflows/workflow.ts`, after the `SkipReason` block (around line 30) add:

```ts
/** Resume safety classification for a single step (Safe Mid-Workflow Resume V1). */
export type StepResumability = 'restartable' | 'skip-if-completed' | 'manual-review' | 'never-resume';
export type StepIdempotency = 'idempotent' | 'non-idempotent' | 'unknown';
export type StepWriteBehavior = 'read-only' | 'workspace-write' | 'external-side-effect';

export interface WorkflowStepResumePolicy {
  resumability: StepResumability;
  idempotency: StepIdempotency;
  writeBehavior: StepWriteBehavior;
}
```

In `WorkflowStep` (interface at ~line 76) add:

```ts
  /** Explicit resume safety classification. When omitted, derived conservatively from accessMode/kind. */
  resume?: WorkflowStepResumePolicy;
```

In `WorkflowDefinition` (~line 98) add:

```ts
  /** Definition version; bump on any resume-incompatible change. Defaults to 1. */
  version?: number;
```

Add `'resuming'` to `WorkflowStatus` (before `'interrupted'`, keep the recovery-only comment for `interrupted`) and to `WORKFLOW_STATUSES`:

```ts
export type WorkflowStatus =
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'timed_out'
  | 'cancelled'
  // Live transitional state during an explicit resume (interrupted → resuming → running → terminal).
  | 'resuming'
  // Recovery-only: set by durable startup recovery, never by the live engine.
  | 'interrupted';
```
```ts
export const WORKFLOW_STATUSES: readonly WorkflowStatus[] = [
  'completed', 'failed', 'stopped', 'timed_out', 'cancelled', 'resuming', 'interrupted',
];
```

- [ ] **Step 2: Create the failing test** `tests/unit/step-resume-policy.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { resolveStepResumePolicy } from '../../src/core/workflows/resume/step-resume-policy.js';
import type { WorkflowStep } from '../../src/core/workflows/workflow.js';

const base: WorkflowStep = { id: 's', capabilityType: 'common', capabilityId: 'delegate' };

describe('resolveStepResumePolicy', () => {
  it('uses an explicit policy verbatim when present', () => {
    const step: WorkflowStep = {
      ...base,
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' },
    };
    expect(resolveStepResumePolicy(step)).toEqual(step.resume);
  });

  it('defaults a read-only capability step to restartable/unknown/read-only', () => {
    expect(resolveStepResumePolicy(base)).toEqual({
      resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'read-only',
    });
  });

  it('defaults a verification step to restartable/idempotent/read-only', () => {
    expect(resolveStepResumePolicy({ ...base, kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution' }))
      .toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
  });

  it('defaults a workspace-write step to manual-review/non-idempotent/workspace-write', () => {
    expect(resolveStepResumePolicy({ ...base, accessMode: 'workspace-write' })).toEqual({
      resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write',
    });
  });
});
```

- [ ] **Step 3: Run it — expect FAIL** (`Cannot find module .../step-resume-policy.js`).

Run: `npx vitest run tests/unit/step-resume-policy.test.ts`

- [ ] **Step 4: Implement** `src/core/workflows/resume/step-resume-policy.ts`:

```ts
import { isWriteAccess } from '../../capabilities/access-policy.js';
import type { WorkflowStep, WorkflowStepResumePolicy } from '../workflow.js';

/**
 * Resolves a step's resume policy. Explicit metadata on the step wins. Otherwise a
 * conservative default is derived: deterministic verification steps are restartable and
 * idempotent (they only read); write steps default to manual-review/non-idempotent; all
 * other (read-only) steps are restartable with UNKNOWN idempotency (never assumed idempotent).
 */
export function resolveStepResumePolicy(step: WorkflowStep): WorkflowStepResumePolicy {
  if (step.resume) return step.resume;
  if (step.kind === 'verification') {
    return { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' };
  }
  if (isWriteAccess(step.accessMode ?? 'read-only')) {
    return { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' };
  }
  return { resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'read-only' };
}
```

- [ ] **Step 5: Run test — expect PASS.** Then `npm test` (must stay green; `WORKFLOW_STATUSES` change may touch `tests/unit/workflow-freeze.test.ts` — if that test asserts the exact status list, update its expectation to include `'resuming'` and note it in the commit).

Run: `npx vitest run tests/unit/step-resume-policy.test.ts && npm test`

- [ ] **Step 6: Commit.**

```bash
git add src/core/workflows/workflow.ts src/core/workflows/resume/step-resume-policy.ts tests/unit/step-resume-policy.test.ts tests/unit/workflow-freeze.test.ts
git commit -m "feat(core): add step resume-policy model and conservative defaults

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.2: Resume value types

**Files:**
- Create: `src/core/workflows/resume/resume-types.ts`
- Modify: `src/core/errors/error-codes.ts`
- Test: (compile-only; exercised by later tasks)

- [ ] **Step 1: Add error codes.** In `src/core/errors/error-codes.ts`, append to the `ERROR_CODES` array (before the closing `] as const;`), grouped with a comment:

```ts
  // Resume (Safe Mid-Workflow Resume V1)
  'WORKFLOW_NOT_INTERRUPTED',
  'WORKFLOW_NOT_RESUMABLE',
  'WORKFLOW_REQUIRES_REVIEW',
  'WORKFLOW_DEFINITION_CHANGED',
  'WORKFLOW_STATE_INCONSISTENT',
  'WORKFLOW_ALREADY_ACTIVE',
  'WORKFLOW_LEASE_CONFLICT',
  'WORKFLOW_LEASE_EXPIRED',
  'WORKSPACE_CHANGED',
  'WRITE_OUTCOME_UNKNOWN',
  'RESUME_AUTHORIZATION_REQUIRED',
  'PROVIDER_SESSION_RESUME_UNSAFE',
```

None are retriable (leave `RETRIABLE_CODES` unchanged).

- [ ] **Step 2: Create** `src/core/workflows/resume/resume-types.ts`:

```ts
import type { AccessMode } from '../../capabilities/types.js';

export type ResumeStatus = 'resumable' | 'not-resumable' | 'requires-review';

/** Deterministic reason codes for a resume assessment. */
export type ResumeReasonCode =
  | 'SAFE_NEXT_STEP'
  | 'INTERRUPTED_READ_ONLY_STEP'
  | 'INTERRUPTED_IDEMPOTENT_STEP'
  | 'INTERRUPTED_VERIFICATION_STEP'
  | 'WRITE_OUTCOME_UNKNOWN'
  | 'WORKFLOW_DEFINITION_CHANGED'
  | 'WORKFLOW_VERSION_UNAVAILABLE'
  | 'INPUT_UNAVAILABLE'
  | 'PERSISTED_STATE_INCONSISTENT'
  | 'PROVIDER_SESSION_STALE'
  | 'AUTHORIZATION_REQUIRED'
  | 'STEP_NOT_RESUMABLE'
  | 'TERMINAL_RUN'
  | 'ALREADY_ACTIVE';

export interface ResumeAssessment {
  status: ResumeStatus;
  resumeFromStepId?: string;
  reasonCode: ResumeReasonCode;
  details?: string[];
  requiresWriteAuthorization: boolean;
  providerSessionReuseAllowed: boolean;
  assessedAt: string;
}

export type ProviderSessionStrategy = 'new-session' | 'reuse-session' | 'stateless';

export interface WorkflowResumePlan {
  workflowRunId: string;
  workflowId: string;
  resumeFromStepId: string;
  preservedStepIds: string[];
  restartedStepIds: string[];
  remainingStepIds: string[];
  requiredAccessMode: AccessMode;
  providerSessionStrategy: ProviderSessionStrategy;
  reasonCode: ResumeReasonCode;
  createdAt: string;
}

export interface RunLease {
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
  heartbeatAt: string;
}

export interface ResumeHistoryEntry {
  resumeAttempt: number;
  resumeFromStepId: string;
  reasonCode: ResumeReasonCode;
  ownerId: string;
  resumedAt: string;
}

export type WorkspaceComparison = 'unchanged' | 'changed' | 'unknown';

export interface WorkspaceFingerprint {
  available: boolean;
  gitHead?: string;
  gitDirty?: boolean;
  capturedAt: string;
}
```

- [ ] **Step 3: Run** `npx tsc -p tsconfig.json --noEmit` — expect exit 0. Then `npm test` (error-codes count may be asserted in `tests/unit/orchestrator-error.test.ts`; if it asserts a count, update it).

- [ ] **Step 4: Commit.**

```bash
git add src/core/workflows/resume/resume-types.ts src/core/errors/error-codes.ts tests/unit/orchestrator-error.test.ts
git commit -m "feat(core): add resume value types and resume error codes

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.3: Workflow definition fingerprint

**Files:**
- Create: `src/core/workflows/resume/workflow-fingerprint.ts`
- Test: `tests/unit/workflow-fingerprint.test.ts`

- [ ] **Step 1: Failing test** `tests/unit/workflow-fingerprint.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';

const def: WorkflowDefinition = {
  id: 'w', description: 'd', version: 1,
  steps: [
    { id: 'a', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'b', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write',
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' } },
  ],
};

describe('computeWorkflowFingerprint', () => {
  it('is stable across calls', () => {
    expect(computeWorkflowFingerprint(def)).toBe(computeWorkflowFingerprint(def));
  });
  it('changes when step order changes', () => {
    const reordered = { ...def, steps: [def.steps[1]!, def.steps[0]!] };
    expect(computeWorkflowFingerprint(reordered)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('changes when a capability id changes', () => {
    const changed = { ...def, steps: [{ ...def.steps[0]!, capabilityId: 'review' }, def.steps[1]!] };
    expect(computeWorkflowFingerprint(changed)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('changes when a resume policy changes', () => {
    const changed = {
      ...def,
      steps: [def.steps[0]!, { ...def.steps[1]!, resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } as const }],
    };
    expect(computeWorkflowFingerprint(changed)).not.toBe(computeWorkflowFingerprint(def));
  });
  it('ignores non-structural fields like description', () => {
    expect(computeWorkflowFingerprint({ ...def, description: 'different' })).toBe(computeWorkflowFingerprint(def));
  });
});
```

- [ ] **Step 2: Run — expect FAIL** (module missing). `npx vitest run tests/unit/workflow-fingerprint.test.ts`

- [ ] **Step 3: Implement** `src/core/workflows/resume/workflow-fingerprint.ts`:

```ts
import { createHash } from 'node:crypto';
import type { WorkflowDefinition } from '../workflow.js';
import { resolveStepResumePolicy } from './step-resume-policy.js';

/**
 * Deterministic fingerprint over the resume-relevant STRUCTURE of a workflow definition:
 * version, ordered step ids, capability requirements, access modes, kind, optionality, and
 * the resolved resume policy of every step. Non-structural fields (description, prepare/interpret
 * closures) are excluded. Used to prove a definition has not changed incompatibly before resume.
 */
export function computeWorkflowFingerprint(def: WorkflowDefinition): string {
  const canonical = {
    id: def.id,
    version: def.version ?? 1,
    steps: def.steps.map((s) => ({
      id: s.id,
      kind: s.kind ?? 'capability',
      capabilityType: s.capabilityType,
      capabilityId: s.capabilityId,
      accessMode: s.accessMode ?? 'read-only',
      optional: s.optional === true,
      resume: resolveStepResumePolicy(s),
    })),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
```

- [ ] **Step 4: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/workflow-fingerprint.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/resume/workflow-fingerprint.ts tests/unit/workflow-fingerprint.test.ts
git commit -m "feat(core): add workflow-definition fingerprint over resume-relevant structure

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.4: Resume assessment (the deterministic decision)

**Files:**
- Create: `src/core/workflows/resume/resume-assessment.ts`
- Test: `tests/unit/resume-assessment.test.ts`

Assessment is a pure function of the persisted run + current definition. It NEVER consults a provider. Logic order (first match wins):

1. Terminal run → `not-resumable` / `TERMINAL_RUN`.
2. Live (`created`/`running`/`resuming`) → `not-resumable` / `ALREADY_ACTIVE`.
3. Not `interrupted` → (unreachable given 1–2) treated as inconsistent.
4. Fingerprint absent on run → `not-resumable` / `WORKFLOW_VERSION_UNAVAILABLE`.
5. Fingerprint mismatch → `not-resumable` / `WORKFLOW_DEFINITION_CHANGED`.
6. Missing/blank persisted input objective → `not-resumable` / `INPUT_UNAVAILABLE`.
7. Persisted step order not a prefix of definition step ids → `not-resumable` / `PERSISTED_STATE_INCONSISTENT`.
8. Any step with `interruptionReason === 'write-outcome-unknown'` → `requires-review` / `WRITE_OUTCOME_UNKNOWN`, `requiresWriteAuthorization=false` (blocked regardless of auth).
9. Otherwise find the first non-`completed`/non-`skipped` step in definition order = the resume point:
   - policy `never-resume` → `not-resumable` / `STEP_NOT_RESUMABLE`.
   - policy `manual-review` → `requires-review` / `STEP_NOT_RESUMABLE`.
   - writeBehavior !== `read-only` and idempotency !== `idempotent` → `requires-review` / `WRITE_OUTCOME_UNKNOWN` (unknown idempotency never assumed safe).
   - else resumable; reason = `INTERRUPTED_VERIFICATION_STEP` (kind verification) / `INTERRUPTED_IDEMPOTENT_STEP` (idempotent) / `INTERRUPTED_READ_ONLY_STEP` (read-only) / `SAFE_NEXT_STEP` (a not-started step after completed ones).
10. `requiresWriteAuthorization` = true iff the resume point OR any later definition step needs write access (`accessMode` write) AND is not already completed. `providerSessionReuseAllowed` = false always (V1 conservative).

- [ ] **Step 1: Failing test** `tests/unit/resume-assessment.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { assessResume } from '../../src/core/workflows/resume/resume-assessment.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

const def: WorkflowDefinition = {
  id: 'rescue', description: 'd', version: 1,
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'propose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'apply', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write', optional: true,
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' } },
    { id: 'verify-execution', kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution' },
    { id: 'verify-review', capabilityType: 'common', capabilityId: 'review' },
  ],
};
const fp = computeWorkflowFingerprint(def);
const runBase = () => makeRun({ workflowId: 'rescue', status: 'interrupted', workflowDefinitionFingerprint: fp, workflowDefinitionVersion: 1, input: { objective: 'fix it' } });

describe('assessResume', () => {
  it('resumes from an interrupted verification step', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'skipped' }),
      makeStep({ stepId: 'verify-execution', status: 'interrupted', interruptionReason: 'host-restarted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('verify-execution');
    expect(a.reasonCode).toBe('INTERRUPTED_VERIFICATION_STEP');
    expect(a.requiresWriteAuthorization).toBe(false);
    expect(a.providerSessionReuseAllowed).toBe(false);
  });

  it('reuses completed diagnose and resumes from an interrupted read-only propose', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'interrupted', interruptionReason: 'host-restarted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('propose');
    expect(a.reasonCode).toBe('INTERRUPTED_READ_ONLY_STEP');
    expect(a.requiresWriteAuthorization).toBe(true); // apply still ahead
  });

  it('blocks an interrupted write with write-outcome-unknown as requires-review', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'interrupted', write: true, interruptionReason: 'write-outcome-unknown' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('requires-review');
    expect(a.reasonCode).toBe('WRITE_OUTCOME_UNKNOWN');
  });

  it('reuses a completed apply and resumes from verify-execution', () => {
    const run = runBase();
    run.steps = [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'completed', write: true }),
      makeStep({ stepId: 'verify-execution', status: 'interrupted' }),
    ];
    const a = assessResume(run, def, { now: () => 0 });
    expect(a.status).toBe('resumable');
    expect(a.resumeFromStepId).toBe('verify-execution');
    expect(a.requiresWriteAuthorization).toBe(false); // no write ahead
  });

  it('rejects a terminal run', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'completed', workflowDefinitionFingerprint: fp });
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'TERMINAL_RUN' });
  });

  it('rejects a live/running run as already active', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'running', workflowDefinitionFingerprint: fp });
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'ALREADY_ACTIVE' });
  });

  it('rejects a changed definition fingerprint', () => {
    const run = runBase();
    run.workflowDefinitionFingerprint = 'stale';
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'WORKFLOW_DEFINITION_CHANGED' });
  });

  it('rejects a run with no persisted fingerprint (pre-migration)', () => {
    const run = runBase();
    delete (run as { workflowDefinitionFingerprint?: string }).workflowDefinitionFingerprint;
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'WORKFLOW_VERSION_UNAVAILABLE' });
  });

  it('rejects missing input objective', () => {
    const run = runBase();
    run.input = {};
    run.steps = [makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'INPUT_UNAVAILABLE' });
  });

  it('rejects inconsistent persisted step order (not a prefix of the definition)', () => {
    const run = runBase();
    run.steps = [makeStep({ stepId: 'propose', status: 'completed' }), makeStep({ stepId: 'diagnose', status: 'interrupted' })];
    expect(assessResume(run, def, { now: () => 0 })).toMatchObject({ status: 'not-resumable', reasonCode: 'PERSISTED_STATE_INCONSISTENT' });
  });

  it('rejects unknown idempotency on a non-read-only interrupted step', () => {
    const writeUnknown: WorkflowDefinition = {
      id: 'w', description: 'd', version: 1,
      steps: [{ id: 'x', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write',
        resume: { resumability: 'restartable', idempotency: 'unknown', writeBehavior: 'workspace-write' } }],
    };
    const run = makeRun({ workflowId: 'w', status: 'interrupted', workflowDefinitionVersion: 1,
      workflowDefinitionFingerprint: computeWorkflowFingerprint(writeUnknown), input: { objective: 'go' },
      steps: [makeStep({ stepId: 'x', status: 'interrupted' })] });
    expect(assessResume(run, writeUnknown, { now: () => 0 })).toMatchObject({ status: 'requires-review', reasonCode: 'WRITE_OUTCOME_UNKNOWN' });
  });
});
```

Note: `makeRun`/`makeStep` accept `Partial<...>` overrides — the new persisted fields (`workflowDefinitionFingerprint`, etc.) are added to `PersistedWorkflowRun` in Task 2.1, so **do Task 2.1's `records.ts` type change first if `tsc` complains here**, or run this task after 2.1. To keep Group 1 pure, add the fields to `records.ts` now as part of Step 2 below (they are plain optional fields; the SQLite work stays in Group 2).

- [ ] **Step 2: Add persisted resume fields to `records.ts`** (types only — storage wiring is Group 2). In `PersistedWorkflowRun` (after `interruptionReason?` at ~line 77) add:

```ts
  /** Definition identity captured at run start (resume compatibility proof). */
  workflowDefinitionVersion?: number;
  workflowDefinitionFingerprint?: string;
  /** Resume bookkeeping (Safe Mid-Workflow Resume V1). */
  resumeAttempt?: number;
  lastResumedAt?: string;
  resumeHistory?: import('../workflows/resume/resume-types.js').ResumeHistoryEntry[];
  resumeAssessment?: import('../workflows/resume/resume-types.js').ResumeAssessment;
  workspaceFingerprint?: import('../workflows/resume/resume-types.js').WorkspaceFingerprint;
  /** Execution lease (single-host double-resume guard). */
  lease?: import('../workflows/resume/resume-types.js').RunLease;
  /** Verification attempt history (fresh evidence per resume; never merged). */
  verificationAttempts?: unknown[];
  activeVerificationAttempt?: number;
```
Add `'resuming'` to `RunStatus` — it already resolves via `WorkflowStatus`, so no change needed to the `RunStatus` alias (confirm: `RunStatus = 'created' | 'running' | WorkflowStatus`, and `WorkflowStatus` now includes `'resuming'`). Keep `TERMINAL_RUN_STATUSES` unchanged (resuming is non-terminal).

- [ ] **Step 3: Run the test — expect FAIL** (`assessResume` missing). `npx vitest run tests/unit/resume-assessment.test.ts`

- [ ] **Step 4: Implement** `src/core/workflows/resume/resume-assessment.ts`:

```ts
import { isWriteAccess } from '../../capabilities/access-policy.js';
import { TERMINAL_RUN_STATUSES, type PersistedWorkflowRun } from '../../persistence/records.js';
import { isoAt } from '../../persistence/serialization.js';
import type { WorkflowDefinition } from '../workflow.js';
import { computeWorkflowFingerprint } from './workflow-fingerprint.js';
import { resolveStepResumePolicy } from './step-resume-policy.js';
import type { ResumeAssessment, ResumeReasonCode, ResumeStatus } from './resume-types.js';

export interface AssessResumeOptions {
  now?: () => number;
}

/** Statuses that mean the run is still actively owned/executing. */
const LIVE_STATUSES = new Set(['created', 'running', 'resuming']);

/**
 * Deterministically assesses whether an interrupted run may be resumed. Pure: reads only the
 * persisted run + current definition; never consults a provider or LLM. See plan §4–§6.
 */
export function assessResume(
  run: PersistedWorkflowRun,
  def: WorkflowDefinition,
  opts: AssessResumeOptions = {},
): ResumeAssessment {
  const assessedAt = isoAt((opts.now ?? Date.now)());
  const build = (status: ResumeStatus, reasonCode: ResumeReasonCode, extra: Partial<ResumeAssessment> = {}): ResumeAssessment => ({
    status,
    reasonCode,
    requiresWriteAuthorization: false,
    providerSessionReuseAllowed: false, // V1: always a new session.
    assessedAt,
    ...extra,
  });

  if (TERMINAL_RUN_STATUSES.has(run.status)) return build('not-resumable', 'TERMINAL_RUN');
  if (LIVE_STATUSES.has(run.status)) return build('not-resumable', 'ALREADY_ACTIVE');
  // Only 'interrupted' remains.

  if (!run.workflowDefinitionFingerprint) return build('not-resumable', 'WORKFLOW_VERSION_UNAVAILABLE');
  if (run.workflowDefinitionFingerprint !== computeWorkflowFingerprint(def)) {
    return build('not-resumable', 'WORKFLOW_DEFINITION_CHANGED');
  }

  const objective = (run.input as { objective?: unknown } | undefined)?.objective;
  if (typeof objective !== 'string' || objective.trim() === '') return build('not-resumable', 'INPUT_UNAVAILABLE');

  // Persisted steps must be a prefix of the definition's step order.
  const defIds = def.steps.map((s) => s.id);
  for (let i = 0; i < run.steps.length; i++) {
    if (run.steps[i]!.stepId !== defIds[i]) return build('not-resumable', 'PERSISTED_STATE_INCONSISTENT');
  }

  // Any write with unknown outcome blocks the whole run regardless of everything else.
  if (run.steps.some((s) => s.interruptionReason === 'write-outcome-unknown')) {
    return build('requires-review', 'WRITE_OUTCOME_UNKNOWN', {
      details: ['An interrupted write step has an unknown outcome; resolve it before resuming.'],
    });
  }

  const settled = new Set(run.steps.filter((s) => s.status === 'completed' || s.status === 'skipped').map((s) => s.stepId));
  const resumeStep = def.steps.find((s) => !settled.has(s.id));
  if (!resumeStep) return build('not-resumable', 'PERSISTED_STATE_INCONSISTENT', { details: ['No unsettled step to resume.'] });

  const policy = resolveStepResumePolicy(resumeStep);
  const requiresWriteAuthorization = def.steps.some(
    (s) => !settled.has(s.id) && isWriteAccess(s.accessMode ?? 'read-only'),
  );

  if (policy.resumability === 'never-resume') return build('not-resumable', 'STEP_NOT_RESUMABLE', { requiresWriteAuthorization });
  if (policy.resumability === 'manual-review') {
    return build('requires-review', 'STEP_NOT_RESUMABLE', { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
  }
  if (policy.writeBehavior !== 'read-only' && policy.idempotency !== 'idempotent') {
    return build('requires-review', 'WRITE_OUTCOME_UNKNOWN', { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
  }

  const persistedStep = run.steps.find((s) => s.stepId === resumeStep.id);
  const wasInterrupted = persistedStep?.status === 'interrupted';
  const reason: ResumeReasonCode = !wasInterrupted
    ? 'SAFE_NEXT_STEP'
    : resumeStep.kind === 'verification'
      ? 'INTERRUPTED_VERIFICATION_STEP'
      : policy.idempotency === 'idempotent'
        ? 'INTERRUPTED_IDEMPOTENT_STEP'
        : 'INTERRUPTED_READ_ONLY_STEP';

  return build('resumable', reason, { resumeFromStepId: resumeStep.id, requiresWriteAuthorization });
}
```

- [ ] **Step 5: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/resume-assessment.test.ts && npm test`

- [ ] **Step 6: Commit.**

```bash
git add src/core/workflows/resume/resume-assessment.ts src/core/persistence/records.ts tests/unit/resume-assessment.test.ts
git commit -m "feat(core): add deterministic resume assessment and persisted resume fields

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.5: Resume planner

**Files:**
- Create: `src/core/workflows/resume/resume-planner.ts`
- Test: `tests/unit/resume-planner.test.ts`

- [ ] **Step 1: Failing test** `tests/unit/resume-planner.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildResumePlan } from '../../src/core/workflows/resume/resume-planner.js';
import { assessResume } from '../../src/core/workflows/resume/resume-assessment.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

const def: WorkflowDefinition = {
  id: 'rescue', description: 'd', version: 1,
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'propose', capabilityType: 'common', capabilityId: 'delegate' },
    { id: 'apply', capabilityType: 'native', capabilityId: 'apply-diff', accessMode: 'workspace-write', optional: true,
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' } },
    { id: 'verify-execution', kind: 'verification', capabilityType: 'native', capabilityId: 'verify-execution' },
    { id: 'verify-review', capabilityType: 'common', capabilityId: 'review' },
  ],
};

describe('buildResumePlan', () => {
  it('partitions preserved / restarted / remaining and uses new-session strategy', () => {
    const run = makeRun({
      workflowRunId: 'r1', workflowId: 'rescue', status: 'interrupted',
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def), workflowDefinitionVersion: 1,
      input: { objective: 'fix' },
      steps: [
        makeStep({ stepId: 'diagnose', status: 'completed' }),
        makeStep({ stepId: 'propose', status: 'completed' }),
        makeStep({ stepId: 'apply', status: 'skipped' }),
        makeStep({ stepId: 'verify-execution', status: 'interrupted' }),
      ],
    });
    const assessment = assessResume(run, def, { now: () => 0 });
    const plan = buildResumePlan(run, def, assessment, { now: () => 0 });
    expect(plan.resumeFromStepId).toBe('verify-execution');
    expect(plan.preservedStepIds).toEqual(['diagnose', 'propose', 'apply']);
    expect(plan.restartedStepIds).toEqual(['verify-execution']);
    expect(plan.remainingStepIds).toEqual(['verify-review']);
    expect(plan.requiredAccessMode).toBe('read-only');
    expect(plan.providerSessionStrategy).toBe('new-session');
    expect(plan.reasonCode).toBe('INTERRUPTED_VERIFICATION_STEP');
  });

  it('throws for a non-resumable assessment', () => {
    const run = makeRun({ workflowId: 'rescue', status: 'completed' });
    const assessment = assessResume(run, def, { now: () => 0 });
    expect(() => buildResumePlan(run, def, assessment, { now: () => 0 })).toThrowError(/not resumable/i);
  });
});
```

- [ ] **Step 2: Run — expect FAIL.** `npx vitest run tests/unit/resume-planner.test.ts`

- [ ] **Step 3: Implement** `src/core/workflows/resume/resume-planner.ts`:

```ts
import { isWriteAccess } from '../../capabilities/access-policy.js';
import { OrchestratorError } from '../../errors/orchestrator-error.js';
import { isoAt } from '../../persistence/serialization.js';
import type { PersistedWorkflowRun } from '../../persistence/records.js';
import type { AccessMode } from '../../capabilities/types.js';
import type { WorkflowDefinition } from '../workflow.js';
import type { ResumeAssessment, WorkflowResumePlan } from './resume-types.js';

export interface BuildResumePlanOptions {
  now?: () => number;
}

/**
 * Builds a deterministic, inspectable resume plan from a RESUMABLE assessment. The plan is
 * re-validated (assessment recomputed) immediately before execution to avoid stale decisions.
 * Provider session strategy is always `new-session` in V1 (conservative).
 */
export function buildResumePlan(
  run: PersistedWorkflowRun,
  def: WorkflowDefinition,
  assessment: ResumeAssessment,
  opts: BuildResumePlanOptions = {},
): WorkflowResumePlan {
  if (assessment.status !== 'resumable' || !assessment.resumeFromStepId) {
    throw new OrchestratorError(
      'WORKFLOW_NOT_RESUMABLE',
      `Run '${run.workflowRunId}' is not resumable (${assessment.status}: ${assessment.reasonCode})`,
    );
  }
  const ids = def.steps.map((s) => s.id);
  const idx = ids.indexOf(assessment.resumeFromStepId);
  const preservedStepIds = ids.slice(0, idx);
  const restartedStepIds = [assessment.resumeFromStepId];
  const remainingStepIds = ids.slice(idx + 1);
  const requiredAccessMode: AccessMode = def.steps
    .slice(idx)
    .some((s) => isWriteAccess(s.accessMode ?? 'read-only'))
    ? 'workspace-write'
    : 'read-only';

  return {
    workflowRunId: run.workflowRunId,
    workflowId: run.workflowId,
    resumeFromStepId: assessment.resumeFromStepId,
    preservedStepIds,
    restartedStepIds,
    remainingStepIds,
    requiredAccessMode,
    providerSessionStrategy: 'new-session',
    reasonCode: assessment.reasonCode,
    createdAt: isoAt((opts.now ?? Date.now)()),
  };
}
```

- [ ] **Step 4: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/resume-planner.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/resume/resume-planner.ts tests/unit/resume-planner.test.ts
git commit -m "feat(core): add deterministic resume planner

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.6: Workspace fingerprint

**Files:**
- Create: `src/core/workflows/resume/workspace-fingerprint.ts`
- Test: `tests/unit/workspace-fingerprint.test.ts`

Git probing is injected (a `GitProbe` function) so tests stay deterministic and core stays free of process spawning at import time.

- [ ] **Step 1: Failing test** `tests/unit/workspace-fingerprint.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { computeWorkspaceFingerprint, compareWorkspaceFingerprint } from '../../src/core/workflows/resume/workspace-fingerprint.js';

describe('workspace fingerprint', () => {
  it('captures git head + dirty via the injected probe', () => {
    const fp = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(fp).toMatchObject({ available: true, gitHead: 'abc', gitDirty: false });
  });

  it('marks unavailable for a non-git workspace', () => {
    const fp = computeWorkspaceFingerprint({ probe: () => ({ available: false }), now: () => 0 });
    expect(fp.available).toBe(false);
    expect(fp.gitHead).toBeUndefined();
  });

  it('compares unchanged when head + dirty match', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: false })).toBe('unchanged');
  });

  it('compares changed when head differs', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'def', dirty: false })).toBe('changed');
  });

  it('compares changed when dirty state differs', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: true })).toBe('changed');
  });

  it('is unknown when either side is unavailable', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: false })).toBe('unknown');
  });
});
```

- [ ] **Step 2: Run — expect FAIL.** `npx vitest run tests/unit/workspace-fingerprint.test.ts`

- [ ] **Step 3: Implement** `src/core/workflows/resume/workspace-fingerprint.ts`:

```ts
import { isoAt } from '../../persistence/serialization.js';
import type { WorkspaceComparison, WorkspaceFingerprint } from './resume-types.js';

export interface GitProbeResult {
  available: boolean;
  head?: string;
  dirty?: boolean;
}
export type GitProbe = () => GitProbeResult;

export interface ComputeWorkspaceOptions {
  probe: GitProbe;
  now?: () => number;
}

/** Lightweight workspace fingerprint (git HEAD + dirty flag). Probe is injected. */
export function computeWorkspaceFingerprint(opts: ComputeWorkspaceOptions): WorkspaceFingerprint {
  const r = opts.probe();
  const capturedAt = isoAt((opts.now ?? Date.now)());
  if (!r.available) return { available: false, capturedAt };
  return {
    available: true,
    capturedAt,
    ...(r.head !== undefined ? { gitHead: r.head } : {}),
    ...(r.dirty !== undefined ? { gitDirty: r.dirty } : {}),
  };
}

/** Compares a persisted fingerprint against a current probe result. */
export function compareWorkspaceFingerprint(
  persisted: WorkspaceFingerprint | undefined,
  current: GitProbeResult,
): WorkspaceComparison {
  if (!persisted || !persisted.available || !current.available) return 'unknown';
  return persisted.gitHead === current.head && (persisted.gitDirty ?? false) === (current.dirty ?? false)
    ? 'unchanged'
    : 'changed';
}
```

- [ ] **Step 4: Run — expect PASS**, then `npm test`.

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/resume/workspace-fingerprint.ts tests/unit/workspace-fingerprint.test.ts
git commit -m "feat(core): add lightweight workspace fingerprint and comparison

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 1.7: Manual write-outcome resolution (pure)

**Files:**
- Create: `src/core/workflows/resume/resolve-interruption.ts`
- Test: `tests/unit/resolve-interruption.test.ts`

A narrow, typed, auditable operation over an interrupted-write run. It does NOT mutate arbitrary state; it only transitions the write step per an explicit operator decision and returns a new run object.

- [ ] **Step 1: Failing test** `tests/unit/resolve-interruption.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { resolveInterruptedWrite } from '../../src/core/workflows/resume/resolve-interruption.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';

function crashedApply() {
  return makeRun({
    workflowRunId: 'r', workflowId: 'rescue', status: 'interrupted',
    input: { objective: 'fix' },
    steps: [
      makeStep({ stepId: 'diagnose', status: 'completed' }),
      makeStep({ stepId: 'propose', status: 'completed' }),
      makeStep({ stepId: 'apply', status: 'interrupted', write: true, interruptionReason: 'write-outcome-unknown' }),
    ],
  });
}

describe('resolveInterruptedWrite', () => {
  it('marks applied with evidence -> apply completed-by-recovery, clears write-outcome-unknown', () => {
    const out = resolveInterruptedWrite(crashedApply(), {
      writeOutcome: 'applied', evidence: ['git diff shows +a+b'], ownerId: 'op', now: () => 0,
    });
    const apply = out.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('completed');
    expect(apply.interruptionReason).toBeUndefined();
    expect(out.status).toBe('interrupted'); // still interrupted overall; now resumable from verify-execution
    expect(out.resolution).toMatchObject({ writeOutcome: 'applied', resolutionSource: 'operator' });
    expect(out.resolution!.resolutionEvidence).toEqual(['git diff shows +a+b']);
  });

  it('rejects applied without evidence', () => {
    expect(() => resolveInterruptedWrite(crashedApply(), { writeOutcome: 'applied', evidence: [], ownerId: 'op', now: () => 0 }))
      .toThrowError(/evidence/i);
  });

  it('marks not-applied -> apply not-applied (skipped), run stays not auto-resumable', () => {
    const out = resolveInterruptedWrite(crashedApply(), { writeOutcome: 'not-applied', evidence: ['no diff'], ownerId: 'op', now: () => 0 });
    const apply = out.steps.find((s) => s.stepId === 'apply')!;
    expect(apply.status).toBe('skipped');
    expect(out.resolution).toMatchObject({ writeOutcome: 'not-applied' });
  });

  it('unknown leaves the run blocked unchanged', () => {
    const out = resolveInterruptedWrite(crashedApply(), { writeOutcome: 'unknown', evidence: [], ownerId: 'op', now: () => 0 });
    expect(out.steps.find((s) => s.stepId === 'apply')!.interruptionReason).toBe('write-outcome-unknown');
    expect(out.resolution).toMatchObject({ writeOutcome: 'unknown' });
  });

  it('rejects a run with no write-outcome-unknown step', () => {
    const run = makeRun({ status: 'interrupted', steps: [makeStep({ stepId: 'diagnose', status: 'completed' })] });
    expect(() => resolveInterruptedWrite(run, { writeOutcome: 'applied', evidence: ['x'], ownerId: 'op', now: () => 0 }))
      .toThrowError(/no interrupted write/i);
  });
});
```

Add the `resolution` field to `PersistedWorkflowRun` (this step's records change), typed below.

- [ ] **Step 2: Add `WriteResolution` type + field.** In `resume-types.ts` add:

```ts
export type WriteOutcome = 'applied' | 'not-applied' | 'unknown';

export interface WriteResolution {
  writeOutcome: WriteOutcome;
  resolutionSource: 'operator';
  resolutionEvidence: string[];
  ownerId: string;
  resolvedAt: string;
}
```

In `records.ts` `PersistedWorkflowRun` add:

```ts
  resolution?: import('../workflows/resume/resume-types.js').WriteResolution;
```

- [ ] **Step 3: Run — expect FAIL.** `npx vitest run tests/unit/resolve-interruption.test.ts`

- [ ] **Step 4: Implement** `src/core/workflows/resume/resolve-interruption.ts`:

```ts
import { OrchestratorError } from '../../errors/orchestrator-error.js';
import { isoAt } from '../../persistence/serialization.js';
import type { PersistedWorkflowRun } from '../../persistence/records.js';
import type { WriteOutcome, WriteResolution } from './resume-types.js';

export interface ResolveInterruptionInput {
  writeOutcome: WriteOutcome;
  evidence: string[];
  ownerId: string;
  now?: () => number;
}

/**
 * Narrow, auditable resolution of an interrupted write with unknown outcome. NOT a generic
 * status editor: it acts only on the single step carrying `write-outcome-unknown`.
 *   applied     -> step `completed` (completed-by-recovery), unknown cleared; requires evidence.
 *   not-applied -> step `skipped` (no relevant change occurred); requires evidence.
 *   unknown     -> unchanged; run stays blocked.
 * The provider is never credited with a response it did not return.
 */
export function resolveInterruptedWrite(
  run: PersistedWorkflowRun,
  input: ResolveInterruptionInput,
): PersistedWorkflowRun {
  const at = isoAt((input.now ?? Date.now)());
  const target = run.steps.find((s) => s.interruptionReason === 'write-outcome-unknown');
  if (!target) {
    throw new OrchestratorError('WORKFLOW_STATE_INCONSISTENT', `Run '${run.workflowRunId}' has no interrupted write to resolve`);
  }
  if ((input.writeOutcome === 'applied' || input.writeOutcome === 'not-applied') && input.evidence.length === 0) {
    throw new OrchestratorError('INVALID_TASK', `writeOutcome '${input.writeOutcome}' requires evidence`);
  }

  const resolution: WriteResolution = {
    writeOutcome: input.writeOutcome,
    resolutionSource: 'operator',
    resolutionEvidence: input.evidence,
    ownerId: input.ownerId,
    resolvedAt: at,
  };

  const steps = run.steps.map((s) => {
    if (s !== target) return s;
    if (input.writeOutcome === 'applied') {
      return { ...s, status: 'completed' as const, summary: 'completed-by-recovery', interruptionReason: undefined, completedAt: at };
    }
    if (input.writeOutcome === 'not-applied') {
      return { ...s, status: 'skipped' as const, summary: 'not-applied (operator)', interruptionReason: undefined, completedAt: at };
    }
    return s; // unknown: unchanged
  });

  return { ...run, steps, resolution, updatedAt: at };
}
```

Note the `interruptionReason: undefined` assignments require `PersistedWorkflowStep.interruptionReason` to be assignable to `undefined` — it is optional, so this is fine; if `tsc` under strict `exactOptionalPropertyTypes` complains, replace with object reconstruction omitting the key.

- [ ] **Step 5: Run — expect PASS**, then `npm test`.

- [ ] **Step 6: Commit.**

```bash
git add src/core/workflows/resume/resolve-interruption.ts src/core/workflows/resume/resume-types.ts src/core/persistence/records.ts tests/unit/resolve-interruption.test.ts
git commit -m "feat(core): add narrow auditable interrupted-write resolution

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Commit Group 2 — `feat(persistence): add resume metadata, leases, and schema v2`

### Task 2.1: Lease methods on the store abstraction + in-memory impl

**Files:**
- Modify: `src/core/persistence/workflow-run-store.ts`
- Create: `src/core/persistence/lease.ts`
- Test: `tests/unit/resume-lease.test.ts`

- [ ] **Step 1: Failing test** `tests/unit/resume-lease.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { LeaseManager, LEASE_DURATION_MS } from '../../src/core/persistence/lease.js';
import { makeRun } from '../support/run-fixtures.js';

function store() {
  const s = new InMemoryWorkflowRunStore();
  s.createRun(makeRun({ workflowRunId: 'r', status: 'interrupted' }));
  return s;
}

describe('LeaseManager', () => {
  it('acquires a lease on an interrupted run', () => {
    const s = store();
    const mgr = new LeaseManager(s, { now: () => 1000 });
    const lease = mgr.acquire('r', 'ownerA');
    expect(lease).toBeDefined();
    expect(lease!.ownerId).toBe('ownerA');
    expect(s.getRun('r')!.lease?.ownerId).toBe('ownerA');
    expect(s.getRun('r')!.status).toBe('resuming');
  });

  it('rejects a second acquisition while a live lease is held', () => {
    const s = store();
    const mgr = new LeaseManager(s, { now: () => 1000 });
    expect(mgr.acquire('r', 'ownerA')).toBeDefined();
    expect(mgr.acquire('r', 'ownerB')).toBeUndefined();
  });

  it('reclaims an expired lease', () => {
    const s = store();
    let t = 1000;
    const mgr = new LeaseManager(s, { now: () => t });
    expect(mgr.acquire('r', 'ownerA')).toBeDefined();
    t += LEASE_DURATION_MS + 1;
    // simulate the still-interrupted run whose owner died (status put back by test):
    const run = s.getRun('r')!; run.status = 'interrupted'; s.updateRun(run);
    expect(mgr.acquire('r', 'ownerB')).toBeDefined();
    expect(s.getRun('r')!.lease?.ownerId).toBe('ownerB');
  });

  it('renews only for the owner and clears on release', () => {
    const s = store();
    let t = 1000;
    const mgr = new LeaseManager(s, { now: () => t });
    mgr.acquire('r', 'ownerA');
    t += 100;
    expect(mgr.renew('r', 'ownerA')).toBe(true);
    expect(mgr.renew('r', 'ownerB')).toBe(false);
    mgr.release('r', 'ownerA');
    expect(s.getRun('r')!.lease).toBeUndefined();
  });
});
```

- [ ] **Step 2: Extend the store interface + in-memory impl.** In `src/core/persistence/workflow-run-store.ts`:

Add to the `WorkflowRunStore` interface:

```ts
  /**
   * Atomically acquire an execution lease on an INTERRUPTED run and transition it to
   * `resuming`. Returns the run only if acquisition succeeded (run interrupted AND lease
   * free or expired). Single-host double-resume guard; the SQLite impl enforces atomicity.
   */
  tryAcquireLease(workflowRunId: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined;
  /** Renew a lease held by `ownerId` (extends expiry + heartbeat). No-op/false otherwise. */
  renewLease(workflowRunId: string, ownerId: string, nowMs: number, durationMs: number): boolean;
  /** Clear a lease held by `ownerId`. */
  releaseLease(workflowRunId: string, ownerId: string): void;
```

Add the import of `isoAt` at top: `import { isoAt } from './serialization.js';`

Add to `InMemoryWorkflowRunStore` (single-threaded ⇒ trivially atomic):

```ts
  tryAcquireLease(id: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined {
    const run = this.runs.get(id);
    if (!run || run.status !== 'interrupted') return undefined;
    const live = run.lease && Date.parse(run.lease.expiresAt) > nowMs;
    if (live) return undefined;
    const at = isoAt(nowMs);
    run.lease = { ownerId, acquiredAt: at, heartbeatAt: at, expiresAt: isoAt(nowMs + durationMs) };
    run.status = 'resuming';
    run.updatedAt = at;
    return clone(run);
  }

  renewLease(id: string, ownerId: string, nowMs: number, durationMs: number): boolean {
    const run = this.runs.get(id);
    if (!run || run.lease?.ownerId !== ownerId) return false;
    const at = isoAt(nowMs);
    run.lease = { ...run.lease, heartbeatAt: at, expiresAt: isoAt(nowMs + durationMs) };
    run.updatedAt = at;
    return true;
  }

  releaseLease(id: string, ownerId: string): void {
    const run = this.runs.get(id);
    if (!run || run.lease?.ownerId !== ownerId) return;
    delete run.lease;
    run.updatedAt = isoAt();
    this.runs.set(id, run);
  }
```

- [ ] **Step 3: Implement** `src/core/persistence/lease.ts`:

```ts
import type { PersistedWorkflowRun } from './records.js';
import type { WorkflowRunStore } from './workflow-run-store.js';
import type { RunLease } from '../workflows/resume/resume-types.js';

/** Local lease defaults (single-host guard). */
export const LEASE_DURATION_MS = 60_000;
export const HEARTBEAT_INTERVAL_MS = 20_000;

export interface LeaseManagerOptions {
  now?: () => number;
  durationMs?: number;
}

/** Thin manager over the store's atomic lease primitives. */
export class LeaseManager {
  private readonly now: () => number;
  private readonly durationMs: number;

  constructor(private readonly store: WorkflowRunStore, opts: LeaseManagerOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.durationMs = opts.durationMs ?? LEASE_DURATION_MS;
  }

  /** Returns the leased run (now `resuming`) or undefined if it could not be acquired. */
  acquire(workflowRunId: string, ownerId: string): PersistedWorkflowRun | undefined {
    return this.store.tryAcquireLease(workflowRunId, ownerId, this.now(), this.durationMs);
  }

  renew(workflowRunId: string, ownerId: string): boolean {
    return this.store.renewLease(workflowRunId, ownerId, this.now(), this.durationMs);
  }

  release(workflowRunId: string, ownerId: string): void {
    this.store.releaseLease(workflowRunId, ownerId);
  }

  currentLease(workflowRunId: string): RunLease | undefined {
    return this.store.getRun(workflowRunId)?.lease;
  }
}
```

- [ ] **Step 4: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/resume-lease.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/core/persistence/workflow-run-store.ts src/core/persistence/lease.ts tests/unit/resume-lease.test.ts
git commit -m "feat(persistence): add atomic run-lease primitives and LeaseManager

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 2.2: SQLite schema v2 migration + lease columns

**Files:**
- Modify: `src/persistence/sqlite/migrations.ts`
- Test: `tests/unit/sqlite-migration-v2.test.ts`

Design: `data` JSON blob already carries all the new `PersistedWorkflowRun` fields for free (it is `JSON.stringify(safe)`). V2 adds queryable/atomic lease columns to `workflow_runs`:
`lease_owner TEXT`, `lease_expires_at TEXT`, plus `resume_attempt INTEGER` (queryable). The blob remains the source of truth for the full lease object; the columns exist so lease acquisition is a single atomic conditional `UPDATE`.

- [ ] **Step 1: Failing test** `tests/unit/sqlite-migration-v2.test.ts`:

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/persistence/sqlite/driver.js';
import { migrate, SCHEMA_VERSION } from '../../src/persistence/sqlite/migrations.js';

const dirs: string[] = [];
function tmp() { const d = mkdtempSync(path.join(tmpdir(), 'orch-mig-')); dirs.push(d); return path.join(d, 'o.db'); }
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

/** Builds a genuine schema-version-1 database (the pre-resume schema). */
function seedV1(dbPath: string): void {
  const db = openDatabase(dbPath);
  db.exec(`
    CREATE TABLE schema_meta (version INTEGER NOT NULL);
    CREATE TABLE workflow_runs (
      workflow_run_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, status TEXT NOT NULL,
      retry_of TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE tasks (task_id TEXT PRIMARY KEY, workflow_run_id TEXT, status TEXT NOT NULL,
      provider TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL);
  `);
  db.prepare('INSERT INTO schema_meta (version) VALUES (1)').run();
  db.prepare('INSERT INTO workflow_runs VALUES (?,?,?,?,?,?,?)')
    .run('old', 'rescue', 'interrupted', null, 't', 't', JSON.stringify({ workflowRunId: 'old', workflowId: 'rescue', status: 'interrupted', input: {}, steps: [], attempt: 1, createdAt: 't', updatedAt: 't' }));
  db.close();
}

describe('schema migration v1 -> v2', () => {
  it('SCHEMA_VERSION is 2', () => { expect(SCHEMA_VERSION).toBe(2); });

  it('migrates a real v1 database without data loss and adds lease columns', () => {
    const dbPath = tmp();
    seedV1(dbPath);
    const db = openDatabase(dbPath);
    migrate(db);
    expect((db.prepare('SELECT version FROM schema_meta').get() as { version: number }).version).toBe(2);
    const cols = (db.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('lease_owner');
    expect(cols).toContain('lease_expires_at');
    expect(cols).toContain('resume_attempt');
    // existing row preserved:
    expect((db.prepare('SELECT workflow_id FROM workflow_runs WHERE workflow_run_id=?').get('old') as { workflow_id: string }).workflow_id).toBe('rescue');
    db.close();
  });

  it('a fresh database initializes directly at v2 with lease columns', () => {
    const db = openDatabase(tmp());
    migrate(db);
    const cols = (db.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('lease_owner');
    db.close();
  });

  it('refuses to open a newer-than-supported schema', () => {
    const dbPath = tmp();
    const db = openDatabase(dbPath);
    db.exec('CREATE TABLE schema_meta (version INTEGER NOT NULL)');
    db.prepare('INSERT INTO schema_meta (version) VALUES (99)').run();
    expect(() => migrate(db)).toThrowError(/newer than supported/);
    db.close();
  });
});
```

- [ ] **Step 2: Run — expect FAIL** (`SCHEMA_VERSION` is 1, columns missing). `npx vitest run tests/unit/sqlite-migration-v2.test.ts`

- [ ] **Step 3: Implement the migration.** In `src/persistence/sqlite/migrations.ts` set `export const SCHEMA_VERSION = 2;`, add the V2 delta constant, and extend `apply`:

```ts
/** V2: add queryable/atomic execution-lease columns (Safe Mid-Workflow Resume V1). The full
 * lease object still lives in the `data` blob; these columns make lease acquisition a single
 * atomic conditional UPDATE and make resume attempts queryable. */
const V2 = `
ALTER TABLE workflow_runs ADD COLUMN lease_owner TEXT;
ALTER TABLE workflow_runs ADD COLUMN lease_expires_at TEXT;
ALTER TABLE workflow_runs ADD COLUMN resume_attempt INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_runs_lease ON workflow_runs (lease_owner);
`;
```

Replace the transaction body:

```ts
  const apply = db.transaction(() => {
    if (current === 0) {
      db.exec(V1);
      db.exec(V2);
      db.prepare('INSERT INTO schema_meta (version) VALUES (?)').run(SCHEMA_VERSION);
      return;
    }
    if (current === 1) {
      db.exec(V2);
      db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION);
    }
  });
  apply();
```

(For a fresh DB, `V1` already includes `resume_attempt`? No — `V1` is the original schema string and must stay byte-identical for the v1 fixture path; apply `V2` on top even for fresh installs, as shown.)

- [ ] **Step 4: Run — expect PASS**, then `npm test` (existing `tests/unit/sqlite-persistence.test.ts` must stay green — the added columns are nullable/defaulted). `npx vitest run tests/unit/sqlite-migration-v2.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/persistence/sqlite/migrations.ts tests/unit/sqlite-migration-v2.test.ts
git commit -m "feat(persistence): migrate durable schema v1 -> v2 with lease columns

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 2.3: SQLite lease methods (atomic) + column persistence

**Files:**
- Modify: `src/persistence/sqlite/sqlite-workflow-run-store.ts`
- Test: extend `tests/unit/sqlite-persistence.test.ts` (add a lease describe block)

- [ ] **Step 1: Failing test** — append to `tests/unit/sqlite-persistence.test.ts` a block (mirror its existing setup for opening a temp DB + `SqliteWorkflowRunStore`):

```ts
describe('SqliteWorkflowRunStore leases (atomic)', () => {
  it('acquires exactly once under contention and reclaims after expiry', () => {
    // open a temp sqlite-backed store `store` with an interrupted run 'r' (see file's helpers)
    const first = store.tryAcquireLease('r', 'A', 1000, 60_000);
    const second = store.tryAcquireLease('r', 'B', 1000, 60_000);
    expect(first).toBeDefined();
    expect(second).toBeUndefined();
    // renew by owner, reject non-owner
    expect(store.renewLease('r', 'A', 1100, 60_000)).toBe(true);
    expect(store.renewLease('r', 'B', 1100, 60_000)).toBe(false);
    // expiry -> put back to interrupted (as recovery would) and reclaim
    const run = store.getRun('r')!; run.status = 'interrupted'; store.updateRun(run);
    expect(store.tryAcquireLease('r', 'B', 1000 + 60_001, 60_000)).toBeDefined();
    store.releaseLease('r', 'B');
    expect(store.getRun('r')!.lease).toBeUndefined();
  });
});
```

(Use the file's existing temp-DB + store construction pattern; seed run `r` as `status: 'interrupted'` via `makeRun`.)

- [ ] **Step 2: Run — expect FAIL** (methods missing). `npx vitest run tests/unit/sqlite-persistence.test.ts`

- [ ] **Step 3: Implement** in `src/persistence/sqlite/sqlite-workflow-run-store.ts`. Add imports:

```ts
import { isoAt } from '../../core/persistence/serialization.js';
import type { RunLease } from '../../core/workflows/resume/resume-types.js';
```

Update `upsert` to also write the lease columns (so blob and columns stay consistent):

```ts
  private upsert(run: PersistedWorkflowRun): void {
    const safe = redactForStorage(run);
    this.db
      .prepare(
        `INSERT INTO workflow_runs (workflow_run_id, workflow_id, status, retry_of, created_at, updated_at, data, lease_owner, lease_expires_at, resume_attempt)
         VALUES (@id, @workflowId, @status, @retryOf, @createdAt, @updatedAt, @data, @leaseOwner, @leaseExpiresAt, @resumeAttempt)
         ON CONFLICT(workflow_run_id) DO UPDATE SET
           workflow_id=@workflowId, status=@status, retry_of=@retryOf,
           updated_at=@updatedAt, data=@data,
           lease_owner=@leaseOwner, lease_expires_at=@leaseExpiresAt, resume_attempt=@resumeAttempt`,
      )
      .run({
        id: safe.workflowRunId,
        workflowId: safe.workflowId,
        status: safe.status,
        retryOf: safe.retryOfWorkflowRunId ?? null,
        createdAt: safe.createdAt,
        updatedAt: safe.updatedAt,
        data: JSON.stringify(safe),
        leaseOwner: safe.lease?.ownerId ?? null,
        leaseExpiresAt: safe.lease?.expiresAt ?? null,
        resumeAttempt: safe.resumeAttempt ?? 0,
      });
  }
```

Add the three lease methods (atomic conditional UPDATE for acquisition):

```ts
  tryAcquireLease(id: string, ownerId: string, nowMs: number, durationMs: number): PersistedWorkflowRun | undefined {
    const at = isoAt(nowMs);
    const expiresAt = isoAt(nowMs + durationMs);
    const nowIso = isoAt(nowMs);
    const acquire = this.db.transaction(() => {
      // Atomic: only when interrupted AND (no lease OR expired).
      const res = this.db
        .prepare(
          `UPDATE workflow_runs SET status='resuming', lease_owner=@owner, lease_expires_at=@expiresAt, updated_at=@at
             WHERE workflow_run_id=@id AND status='interrupted'
               AND (lease_owner IS NULL OR lease_expires_at < @now)`,
        )
        .run({ id, owner: ownerId, expiresAt, at, now: nowIso });
      if (res.changes !== 1) return undefined;
      // Reflect the lease + status inside the JSON blob too (source of truth for full object).
      const run = this.getRun(id)!;
      const lease: RunLease = { ownerId, acquiredAt: at, heartbeatAt: at, expiresAt };
      const updated: PersistedWorkflowRun = { ...run, status: 'resuming', lease, updatedAt: at };
      this.upsert(updated);
      return updated;
    });
    return acquire();
  }

  renewLease(id: string, ownerId: string, nowMs: number, durationMs: number): boolean {
    const run = this.getRun(id);
    if (!run || run.lease?.ownerId !== ownerId) return false;
    const at = isoAt(nowMs);
    const expiresAt = isoAt(nowMs + durationMs);
    this.upsert({ ...run, lease: { ...run.lease, heartbeatAt: at, expiresAt }, updatedAt: at });
    return true;
  }

  releaseLease(id: string, ownerId: string): void {
    const run = this.getRun(id);
    if (!run || run.lease?.ownerId !== ownerId) return;
    const { lease: _drop, ...rest } = run;
    this.upsert({ ...rest, updatedAt: isoAt() } as PersistedWorkflowRun);
  }
```

- [ ] **Step 4: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/sqlite-persistence.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/persistence/sqlite/sqlite-workflow-run-store.ts tests/unit/sqlite-persistence.test.ts
git commit -m "feat(persistence): atomic SQLite lease acquisition and column persistence

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 2.4: Persist definition fingerprint at run start + recovery derives assessment

**Files:**
- Modify: `src/core/workflows/run-persister.ts` (seed captures fingerprint/version)
- Modify: `src/core/workflows/workflow-engine.ts` (pass fingerprint/version into the persister seed)
- Modify: `src/core/persistence/recovery.ts` (attach a derived `resumeAssessment` to interrupted runs when a definition is resolvable)
- Test: extend `tests/unit/workflow-engine-persistence.test.ts` + `tests/unit/persistence-recovery.test.ts`

- [ ] **Step 1: Failing test (engine persists fingerprint).** Add to `tests/unit/workflow-engine-persistence.test.ts`:

```ts
  it('persists the workflow definition version and fingerprint at run start', async () => {
    const { engine, runStore } = setup();
    const res = await engine.run({ workflowId: 'two', providerId: 'capable', objective: 'x' });
    const run = runStore.getRun(res.workflowRunId)!;
    expect(run.workflowDefinitionVersion).toBe(1);
    expect(typeof run.workflowDefinitionFingerprint).toBe('string');
    expect(run.workflowDefinitionFingerprint!.length).toBeGreaterThan(0);
  });
```

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement.** In `run-persister.ts`, extend `RunPersisterSeed`:

```ts
  workflowDefinitionVersion?: number;
  workflowDefinitionFingerprint?: string;
```
and in the constructor's `this.run = { ... }` add:
```ts
      ...(seed.workflowDefinitionVersion !== undefined ? { workflowDefinitionVersion: seed.workflowDefinitionVersion } : {}),
      ...(seed.workflowDefinitionFingerprint !== undefined ? { workflowDefinitionFingerprint: seed.workflowDefinitionFingerprint } : {}),
```

In `workflow-engine.ts`, import the fingerprint helper: `import { computeWorkflowFingerprint } from './resume/workflow-fingerprint.js';` and in the `new RunPersister(...)` seed (around line 99) add:

```ts
      workflowDefinitionVersion: def.version ?? 1,
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def),
```

- [ ] **Step 4: Failing test (recovery derives assessment).** Add to `tests/unit/persistence-recovery.test.ts` a case: seed an interrupted-eligible running run with a matching fingerprint + a `defResolver` that returns the definition; assert the recovered run has `resumeAssessment.status === 'resumable'`. Extend `RecoveryDeps` with an optional resolver:

```ts
  it('derives a resume assessment for recovered runs when a definition resolver is supplied', () => {
    // build runStore with a 'running' rescue-like run whose fingerprint matches `def`
    const summary = recoverInterrupted({ runStore, resolveDefinition: (id) => (id === 'w' ? def : undefined), now: () => 0 });
    expect(summary.runsRecovered).toContain('r');
    const rec = runStore.getRun('r')!;
    expect(rec.resumeAssessment?.status).toBe('resumable');
  });
```

- [ ] **Step 5: Implement recovery hook.** In `recovery.ts` add to `RecoveryDeps`:

```ts
  /** Optional: resolve a workflow definition by id so recovery can attach a resume assessment. */
  resolveDefinition?: (workflowId: string) => import('../workflows/workflow.js').WorkflowDefinition | undefined;
```
Import `assessResume`. After `deps.runStore.updateRun(interruptRun(run, at))`, when a resolver is present, recompute and store the assessment:

```ts
    const interrupted = interruptRun(run, isoAt(now()));
    if (deps.resolveDefinition) {
      const def = deps.resolveDefinition(interrupted.workflowId);
      if (def) interrupted.resumeAssessment = assessResume(interrupted, def, { now });
    }
    deps.runStore.updateRun(interrupted);
```

- [ ] **Step 6: Run all new tests — expect PASS**, then `npm test`.

- [ ] **Step 7: Commit.**

```bash
git add src/core/workflows/run-persister.ts src/core/workflows/workflow-engine.ts src/core/persistence/recovery.ts tests/unit/workflow-engine-persistence.test.ts tests/unit/persistence-recovery.test.ts
git commit -m "feat(persistence): capture definition fingerprint and derive resume assessment at recovery

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Commit Group 3 — `feat(workflows): support explicit safe mid-workflow resume`

### Task 3.1: Rescue step resume policies + version

**Files:**
- Modify: `src/core/workflows/definitions/rescue.ts`
- Test: `tests/unit/rescue-workflow.test.ts` (add a policy assertion) — or a small new assertion in `workflow-fingerprint` usage.

- [ ] **Step 1: Failing test.** Add to `tests/unit/rescue-workflow.test.ts`:

```ts
  it('declares resume policies matching the safe-resume matrix', () => {
    const byId = Object.fromEntries(rescueWorkflow.steps.map((s) => [s.id, s.resume]));
    expect(rescueWorkflow.version).toBe(1);
    expect(byId['diagnose']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
    expect(byId['apply']).toEqual({ resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' });
    expect(byId['verify-execution']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
    expect(byId['verify-review']).toEqual({ resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' });
  });
```

(Ensure `rescueWorkflow` is imported in that test file; add the import if missing.)

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement.** In `rescue.ts` add `version: 1,` to the definition and a `resume` policy to each step:

```ts
// diagnose & propose:
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
// apply:
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' },
// verify-execution & verify-review:
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
```

- [ ] **Step 4: Run — expect PASS**, then `npm test` (fingerprints derived earlier are computed at runtime, so no snapshot breaks).

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/definitions/rescue.ts tests/unit/rescue-workflow.test.ts
git commit -m "feat(workflows): declare rescue step resume policies and definition version

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 3.2: RunPersister resume mode + verification-attempt history

**Files:**
- Modify: `src/core/workflows/run-persister.ts`
- Test: `tests/unit/run-persister-resume.test.ts` (new)

Resume mode: instead of creating a fresh run, the persister loads the existing run, keeps `createdAt`, sets `status='running'`, increments `resumeAttempt`, records `lastResumedAt` + a `resumeHistory` entry, keeps preserved steps, and re-marks steps from the resume point onward as pending. `captureEvidence` pushes prior evidence into `verificationAttempts` before recording new evidence when resuming a verification step.

- [ ] **Step 1: Failing test** `tests/unit/run-persister-resume.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { RunPersister } from '../../src/core/workflows/run-persister.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';
import type { WorkflowContext } from '../../src/core/workflows/workflow.js';

function ctx(): WorkflowContext {
  return { workflowId: 'rescue', workflowRunId: 'r', providerId: 'p', objective: 'o',
    authorizedAccess: 'read-only', executionMode: 'foreground', data: {}, stepResults: [] };
}

describe('RunPersister resume mode', () => {
  it('reuses the run id, preserves createdAt, increments resumeAttempt, records history', () => {
    const store = new InMemoryWorkflowRunStore();
    const original = makeRun({ workflowRunId: 'r', status: 'interrupted', createdAt: '2026-01-01T00:00:00.000Z',
      steps: [makeStep({ stepId: 'diagnose', status: 'completed' }), makeStep({ stepId: 'verify-execution', status: 'interrupted' })] });
    store.createRun(original);

    const p = RunPersister.forResume(store, {
      run: original, resumeFromStepId: 'verify-execution', reasonCode: 'INTERRUPTED_VERIFICATION_STEP', ownerId: 'ownerA',
    });
    const c = ctx();
    p.beginStep(c, 'verify-execution', 'native', 'verify-execution', false);
    const mid = store.getRun('r')!;
    expect(mid.status).toBe('running');
    expect(mid.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(mid.resumeAttempt).toBe(1);
    expect(mid.lastResumedAt).toBeDefined();
    expect(mid.resumeHistory).toHaveLength(1);
    expect(mid.resumeHistory![0]).toMatchObject({ resumeAttempt: 1, resumeFromStepId: 'verify-execution', ownerId: 'ownerA' });
    // preserved completed step remains completed
    expect(mid.steps.find((s) => s.stepId === 'diagnose')!.status).toBe('completed');
  });

  it('archives prior verification evidence into verificationAttempts and never merges', () => {
    const store = new InMemoryWorkflowRunStore();
    const original = makeRun({ workflowRunId: 'r', status: 'interrupted',
      verificationEvidence: { attempted: true, overallOutcome: 'timed_out', commands: [{ command: 'a', outcome: 'passed', workingDirectory: '.' }] },
      steps: [makeStep({ stepId: 'verify-execution', status: 'interrupted' })] });
    store.createRun(original);
    const p = RunPersister.forResume(store, { run: original, resumeFromStepId: 'verify-execution', reasonCode: 'INTERRUPTED_VERIFICATION_STEP', ownerId: 'o' });
    p.captureEvidence({ attempted: true, overallOutcome: 'passed', commands: [{ command: 'a', outcome: 'passed', workingDirectory: '.' }] });
    const run = store.getRun('r')!;
    expect(run.verificationAttempts).toHaveLength(1); // the OLD evidence archived
    expect((run.verificationEvidence as { overallOutcome: string }).overallOutcome).toBe('passed'); // NEW authoritative
  });
});
```

- [ ] **Step 2: Run — expect FAIL** (`forResume` missing).

- [ ] **Step 3: Implement.** In `run-persister.ts` add a static factory and resume bookkeeping. Add imports:

```ts
import type { PersistedWorkflowRun } from '../persistence/records.js';
import type { ResumeReasonCode } from './resume/resume-types.js';
```

Add near the class:

```ts
export interface RunPersisterResumeSeed {
  run: PersistedWorkflowRun;
  resumeFromStepId: string;
  reasonCode: ResumeReasonCode;
  ownerId: string;
  now?: () => number;
}
```

Add a private flag `private resumed = false;` and a private stored `resumeFromStepId`. Add the factory + adjust `captureEvidence`:

```ts
  /** Enter resume mode over an EXISTING run: reuse id, preserve createdAt, bump resume bookkeeping. */
  static forResume(store: WorkflowRunStore, seed: RunPersisterResumeSeed): RunPersister {
    const p = new RunPersister(store, {
      workflowRunId: seed.run.workflowRunId,
      workflowId: seed.run.workflowId,
      providerId: seed.run.providerId ?? '',
      accessMode: seed.run.accessMode ?? 'read-only',
      input: seed.run.input,
      attempt: seed.run.attempt,
    }, { skipCreate: true });
    const at = isoAt((seed.now ?? Date.now)());
    const resumeAttempt = (seed.run.resumeAttempt ?? 0) + 1;
    p.run = {
      ...seed.run,
      status: 'running',
      resumeAttempt,
      lastResumedAt: at,
      updatedAt: at,
      resumeHistory: [
        ...(seed.run.resumeHistory ?? []),
        { resumeAttempt, resumeFromStepId: seed.resumeFromStepId, reasonCode: seed.reasonCode, ownerId: seed.ownerId, resumedAt: at },
      ],
    };
    p.resumed = true;
    p.resumeFromStepId = seed.resumeFromStepId;
    store.updateRun(p.run);
    return p;
  }
```

Change the constructor signature to accept an internal option so the resume factory does not create a duplicate row:

```ts
  constructor(private readonly store: WorkflowRunStore | undefined, seed: RunPersisterSeed, opts: { skipCreate?: boolean } = {}) {
    if (!store) return;
    // ... build this.run as today ...
    if (!opts.skipCreate) store.createRun(this.run);
  }
```

Add fields: `private resumeFromStepId?: string;`

Update `captureEvidence` to archive prior evidence when resuming the verification step:

```ts
  captureEvidence(evidence: unknown): void {
    if (!this.run) return;
    if (this.resumed && this.run.verificationEvidence !== undefined && !this.evidenceArchived) {
      this.run.verificationAttempts = [...(this.run.verificationAttempts ?? []), this.run.verificationEvidence];
      this.run.activeVerificationAttempt = this.run.verificationAttempts.length;
      this.evidenceArchived = true;
    }
    this.run.verificationEvidence = evidence;
    this.flush();
  }
```
Add `private evidenceArchived = false;`

- [ ] **Step 4: Run — expect PASS**, then `npm test`. `npx vitest run tests/unit/run-persister-resume.test.ts && npm test`

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/run-persister.ts tests/unit/run-persister-resume.test.ts
git commit -m "feat(workflows): RunPersister resume mode with attempt history and evidence archival

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 3.3: WorkflowEngine resume execution

**Files:**
- Modify: `src/core/workflows/workflow.ts` (add resume fields to `WorkflowRequest`)
- Modify: `src/core/workflows/workflow-engine.ts` (`resume()` method)
- Test: `tests/unit/resume-execution.test.ts`

Approach: add a new public method `WorkflowEngine.resume(runId, opts)` rather than overloading `run`. It: loads the run + def, recomputes assessment (re-validate immediately, §9), acquires the lease via `LeaseManager` (throw `WORKFLOW_ALREADY_ACTIVE` if not), enforces write authorization (§13), then executes from the resume step by iterating `def.steps` starting at the resume index, seeding `ctx.data` from preserved outputs, pushing preserved `StepResult`s so the summary/counters are truthful, and using `RunPersister.forResume`. On terminal it releases the lease. A heartbeat renews the lease between steps.

`WorkflowRequest` additions (used internally by resume; not from CLI parse):

```ts
  /** Present only for resume: continue an existing run from a given step. */
  resumeFrom?: {
    fromStepId: string;
    reasonCode: import('./resume/resume-types.js').ResumeReasonCode;
    preserved: import('../persistence/records.js').PersistedWorkflowStep[];
    seededData: Record<string, unknown>;
    ownerId: string;
  };
```

Add `LeaseManager` + resume options to `WorkflowEngineDeps`:

```ts
  /** Optional lease manager (single-host double-resume guard); required for resume(). */
  leaseManager?: LeaseManager;
  /** Owner id for leases acquired by this engine instance. */
  leaseOwnerId?: string;
```

- [ ] **Step 1: Failing test** `tests/unit/resume-execution.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CommonCapabilityEngine } from '../../src/core/capabilities/common-engine.js';
import { NativeCapabilityEngine } from '../../src/core/capabilities/native-engine.js';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { TaskManager } from '../../src/core/tasks/task-manager.js';
import { InMemoryWorkflowRunStore } from '../../src/core/persistence/workflow-run-store.js';
import { LeaseManager } from '../../src/core/persistence/lease.js';
import { computeWorkflowFingerprint } from '../../src/core/workflows/resume/workflow-fingerprint.js';
import { CapableProvider } from '../support/capable-provider.js';
import { makeRun, makeStep } from '../support/run-fixtures.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';

const def: WorkflowDefinition = {
  id: 'two', description: 'd', version: 1,
  steps: [
    { id: 'diagnose', capabilityType: 'common', capabilityId: 'delegate', prepare: (c) => ({ objective: c.objective }),
      interpret: (r, c) => { c.data.diagnosis = r.summary ?? ''; },
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
    { id: 'review', capabilityType: 'common', capabilityId: 'review', prepare: (c) => ({ objective: c.objective }),
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' } },
  ],
};

function setup() {
  const providers = new ProviderRegistry();
  providers.register(new CapableProvider({}));
  const taskManager = new TaskManager();
  const common = new CommonCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const native = new NativeCapabilityEngine(providers, { host: 'h', primaryAgent: 'x', taskManager });
  const workflows = new WorkflowRegistry();
  workflows.register(def);
  const runStore = new InMemoryWorkflowRunStore();
  const engine = new WorkflowEngine({
    workflows, providers, discovery: new CapabilityDiscovery(providers), common, native, taskManager,
    runStore, leaseManager: new LeaseManager(runStore), leaseOwnerId: 'ownerA', host: 'h', primaryAgent: 'x',
  });
  return { engine, runStore };
}

function seedInterrupted(runStore: InMemoryWorkflowRunStore) {
  runStore.createRun(makeRun({
    workflowRunId: 'r', workflowId: 'two', providerId: 'capable', status: 'interrupted',
    workflowDefinitionVersion: 1, workflowDefinitionFingerprint: computeWorkflowFingerprint(def),
    input: { objective: 'why fail' },
    steps: [makeStep({ stepId: 'diagnose', status: 'completed', summary: 'delegate: ok' }),
            makeStep({ stepId: 'review', status: 'interrupted' })],
  }));
}

describe('WorkflowEngine.resume', () => {
  it('continues the same run from the interrupted step and completes it', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    const res = await engine.resume('r');
    expect(res.workflowRunId).toBe('r');
    expect(res.status).toBe('completed');
    const run = runStore.getRun('r')!;
    expect(run.status).toBe('completed');
    expect(run.resumeAttempt).toBe(1);
    expect(run.steps.map((s) => [s.stepId, s.status])).toEqual([['diagnose', 'completed'], ['review', 'completed']]);
    expect(run.lease).toBeUndefined(); // cleared at terminal
  });

  it('does not re-execute preserved steps (diagnosis carried from persisted output)', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    const res = await engine.resume('r');
    // review only; diagnose preserved. Completed count reflects both.
    expect(res.steps.find((s) => s.stepId === 'diagnose')!.status).toBe('completed');
  });

  it('rejects a second concurrent resume with WORKFLOW_ALREADY_ACTIVE', async () => {
    const { engine, runStore } = setup();
    seedInterrupted(runStore);
    // Manually hold the lease as another owner:
    runStore.tryAcquireLease('r', 'ownerB', Date.now(), 60_000);
    await expect(engine.resume('r')).rejects.toMatchObject({ code: 'WORKFLOW_ALREADY_ACTIVE' });
  });

  it('rejects resuming a terminal run', async () => {
    const { engine, runStore } = setup();
    runStore.createRun(makeRun({ workflowRunId: 't', workflowId: 'two', status: 'completed',
      workflowDefinitionFingerprint: computeWorkflowFingerprint(def) }));
    await expect(engine.resume('t')).rejects.toMatchObject({ code: 'WORKFLOW_NOT_INTERRUPTED' });
  });

  it('requires workspace-write authorization when a write step remains', async () => {
    // def with a trailing write step, seeded interrupted before it -> resume without --access rejected
    // (construct a small write def; assert rejects RESUME_AUTHORIZATION_REQUIRED)
  });
});
```

(Fill the final case with a write-step def analogous to rescue's `apply`; assert `engine.resume('r')` without `{ accessMode: 'workspace-write' }` rejects `RESUME_AUTHORIZATION_REQUIRED`, and with it, proceeds.)

- [ ] **Step 2: Run — expect FAIL** (`resume` missing).

- [ ] **Step 3: Implement `resume()` in `workflow-engine.ts`.** Add imports:

```ts
import { assessResume } from './resume/resume-assessment.js';
import { buildResumePlan } from './resume/resume-planner.js';
import type { LeaseManager } from '../persistence/lease.js';
import type { PersistedWorkflowStep } from '../persistence/records.js';
```

Add the deps fields (see above). Then:

```ts
  /**
   * Explicitly resume an interrupted run — continues the SAME run from the next safe step.
   * Never called at startup. Re-validates the assessment immediately, acquires an execution
   * lease (double-resume guard), enforces fresh write authorization, then executes from the
   * resume point reusing preserved completed-step outputs. Retry (new run) is unaffected.
   */
  async resume(workflowRunId: string, opts: { accessMode?: AccessMode; timeoutMs?: number } = {}): Promise<WorkflowResult> {
    if (!this.deps.runStore || !this.deps.leaseManager) {
      throw new OrchestratorError('INVALID_CONFIGURATION', 'Resume requires a durable run store and lease manager');
    }
    const runStore = this.deps.runStore;
    const ownerId = this.deps.leaseOwnerId ?? 'engine';

    const existing = runStore.getRun(workflowRunId);
    if (!existing) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${workflowRunId}'`);
    if (existing.status !== 'interrupted') {
      throw new OrchestratorError('WORKFLOW_NOT_INTERRUPTED', `Run '${workflowRunId}' is not interrupted (status '${existing.status}')`);
    }
    const def = this.deps.workflows.require(existing.workflowId);

    // Re-validate immediately (guards against stale plans).
    const assessment = assessResume(existing, def);
    if (assessment.status === 'requires-review') {
      throw new OrchestratorError('WORKFLOW_REQUIRES_REVIEW', `Run '${workflowRunId}' requires review (${assessment.reasonCode})`, assessment);
    }
    if (assessment.status !== 'resumable') {
      const code = assessment.reasonCode === 'WORKFLOW_DEFINITION_CHANGED' ? 'WORKFLOW_DEFINITION_CHANGED' : 'WORKFLOW_NOT_RESUMABLE';
      throw new OrchestratorError(code, `Run '${workflowRunId}' is not resumable (${assessment.reasonCode})`, assessment);
    }
    const plan = buildResumePlan(existing, def, assessment);

    // Fresh authorization: a remaining write step requires explicit workspace-write now.
    const authorizedAccess: AccessMode = opts.accessMode ?? 'read-only';
    if (assessment.requiresWriteAuthorization && !isWriteAccess(authorizedAccess)) {
      throw new OrchestratorError('RESUME_AUTHORIZATION_REQUIRED',
        `Resuming run '${workflowRunId}' needs explicit --access workspace-write`, assessment);
    }

    // Atomically acquire the lease (interrupted -> resuming). Fails if another owner holds it.
    const leased = this.deps.leaseManager.acquire(workflowRunId, ownerId);
    if (!leased) throw new OrchestratorError('WORKFLOW_ALREADY_ACTIVE', `Run '${workflowRunId}' is already being resumed`);

    try {
      const preserved = existing.steps.filter((s) => plan.preservedStepIds.includes(s.stepId));
      const seededData = (existing.output as Record<string, unknown> | undefined) ?? {};
      const request: WorkflowRequest = {
        workflowId: existing.workflowId,
        providerId: existing.providerId!,
        objective: (existing.input as { objective: string }).objective,
        accessMode: authorizedAccess,
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        ...((existing.input as { verification?: unknown }).verification !== undefined
          ? { verification: (existing.input as { verification: never }).verification }
          : {}),
        workflowRunId,
        attempt: existing.attempt,
        resumeFrom: {
          fromStepId: plan.resumeFromStepId,
          reasonCode: plan.reasonCode,
          preserved,
          seededData,
          ownerId,
        },
      };
      return await this.run(request);
    } finally {
      // Terminal state persisted by run(); clear the lease (crash would leave it to expire).
      this.deps.leaseManager.release(workflowRunId, ownerId);
    }
  }
```

Then thread `resumeFrom` into `run()` (the existing method around line 63). Minimal changes:

1. When `request.resumeFrom` is present, use `RunPersister.forResume` instead of the normal `new RunPersister(...)`:

```ts
    const persister = request.resumeFrom
      ? RunPersister.forResume(this.deps.runStore!, {
          run: this.deps.runStore!.getRun(workflowRunId)!,
          resumeFromStepId: request.resumeFrom.fromStepId,
          reasonCode: request.resumeFrom.reasonCode,
          ownerId: request.resumeFrom.ownerId,
        })
      : new RunPersister(this.deps.runStore, { /* existing seed incl. fingerprint/version */ });
```

2. Seed context + preserved results before the loop:

```ts
    if (request.resumeFrom) {
      Object.assign(ctx.data, request.resumeFrom.seededData);
      for (const s of request.resumeFrom.preserved) {
        ctx.stepResults.push({
          stepId: s.stepId,
          capabilityType: (s.capabilityType ?? 'common'),
          capabilityId: (s.capabilityId ?? ''),
          status: (s.status === 'skipped' ? 'skipped' : 'completed'),
          ...(s.summary !== undefined ? { summary: s.summary } : {}),
          ...(s.skipReason !== undefined ? { skipReason: s.skipReason as SkipReason } : {}),
        });
      }
    }
```

3. Skip preserved steps in the loop:

```ts
    for (const step of def.steps) {
      if (request.resumeFrom && request.resumeFrom.preserved.some((p) => p.stepId === step.id)) continue;
      // ... existing body ...
    }
```

4. Heartbeat: after each step boundary, if `request.resumeFrom` and a lease manager is present, `this.deps.leaseManager?.renew(workflowRunId, request.resumeFrom.ownerId)`.

- [ ] **Step 4: Run — expect PASS**, then `npm test`. Verify `npm run lint:boundaries` = 0 violations (resume imports stay within core).

- [ ] **Step 5: Commit.**

```bash
git add src/core/workflows/workflow.ts src/core/workflows/workflow-engine.ts tests/unit/resume-execution.test.ts
git commit -m "feat(workflows): explicit safe mid-workflow resume of the same run

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Commit Group 4 — `feat(host): add resume planning and interruption resolution commands`

### Task 4.1: CLI resume commands

**Files:**
- Create: `src/cli/resume-commands.ts`
- Test: `tests/unit/cli-resume-command.test.ts`

- [ ] **Step 1: Failing test** `tests/unit/cli-resume-command.test.ts` — drive through `ClaudeCodeHost` with a sqlite DB seeded with an interrupted run (mirror `persistence-restart.integration.test.ts` helpers), asserting:
  - `workflow resume-plan <id>` returns `{ ok: true, plan: { resumeFromStepId, preservedStepIds, ... } }`.
  - `workflow resume <id>` returns `{ ok: true, result: { workflowRunId: '<same id>', status: 'completed' } }` and increments `resumeAttempt`.
  - `workflow resume <id>` a second time returns `{ ok: false, error: { code: 'WORKFLOW_NOT_INTERRUPTED' } }` (already completed).
  - `workflow resolve-interruption <id> --write-outcome applied --evidence "diff"` on a write-outcome-unknown run returns `{ ok: true }` and flips apply to completed.
  - `resolve-interruption ... --write-outcome applied` with no evidence → `{ ok: false, error: { code: 'INVALID_TASK' } }`.

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement** `src/cli/resume-commands.ts` (follows the exact `Ok`/`Err`/`fail`/`flag` shape from `persistence-commands.ts`):

```ts
import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import { ACCESS_MODES, type AccessMode } from '../core/capabilities/types.js';
import { assessResume } from '../core/workflows/resume/resume-assessment.js';
import { buildResumePlan } from '../core/workflows/resume/resume-planner.js';
import { resolveInterruptedWrite } from '../core/workflows/resume/resolve-interruption.js';
import type { WorkflowRunStore } from '../core/persistence/workflow-run-store.js';
import type { WorkflowRegistry } from '../core/workflows/workflow-registry.js';
import type { WorkflowEngine } from '../core/workflows/workflow-engine.js';
import type { WorkflowResult } from '../core/workflows/workflow.js';

export interface ResumeCommandDeps {
  runStore: WorkflowRunStore;
  workflows: WorkflowRegistry;
  workflowEngine: WorkflowEngine;
  leaseOwnerId: string;
}

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: OrchestratorErrorJSON };

function fail(e: unknown): Err {
  if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
  return { ok: false, error: new OrchestratorError('HOST_INTEGRATION_ERROR', e instanceof Error ? e.message : 'error').toJSON() };
}
function flag(argv: string[], name: string): string | undefined { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }
function flags(argv: string[], name: string): string[] { const out: string[] = []; for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[++i]!); return out; }

/** `/ai:workflow resume-plan <id>` — inspect the deterministic plan without executing. */
export function runResumePlanCommand(argv: string[], deps: ResumeCommandDeps): Ok<{ assessment: unknown; plan?: unknown }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const run = deps.runStore.getRun(id);
    if (!run) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    const def = deps.workflows.require(run.workflowId);
    const assessment = assessResume(run, def);
    if (assessment.status !== 'resumable') return { ok: true, assessment };
    return { ok: true, assessment, plan: buildResumePlan(run, def, assessment) };
  } catch (e) { return fail(e); }
}

/** `/ai:workflow resume <id> [--access <mode>]` — continue the SAME run. */
export async function runResumeCommand(argv: string[], deps: ResumeCommandDeps): Promise<Ok<{ result: WorkflowResult }> | Err> {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const access = flag(argv, '--access');
    if (access !== undefined && !(ACCESS_MODES as readonly string[]).includes(access)) {
      throw new OrchestratorError('INVALID_TASK', `Invalid --access '${access}'`);
    }
    const result = await deps.workflowEngine.resume(id, { ...(access ? { accessMode: access as AccessMode } : {}) });
    return { ok: true, result };
  } catch (e) { return fail(e); }
}

/** `/ai:workflow resolve-interruption <id> --write-outcome <applied|not-applied|unknown> [--evidence <text>]...` */
export function runResolveInterruptionCommand(argv: string[], deps: ResumeCommandDeps): Ok<{ run: unknown }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const outcome = flag(argv, '--write-outcome');
    if (outcome !== 'applied' && outcome !== 'not-applied' && outcome !== 'unknown') {
      throw new OrchestratorError('INVALID_TASK', `--write-outcome must be applied|not-applied|unknown`);
    }
    const run = deps.runStore.getRun(id);
    if (!run) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    const resolved = resolveInterruptedWrite(run, { writeOutcome: outcome, evidence: flags(argv, '--evidence'), ownerId: deps.leaseOwnerId });
    deps.runStore.updateRun(resolved);
    return { ok: true, run: { workflowRunId: resolved.workflowRunId, resolution: resolved.resolution } };
  } catch (e) { return fail(e); }
}
```

- [ ] **Step 4: Run — expect FAIL still** until Task 4.2 wires the host. Wire host first, then run.

- [ ] **Step 5: (deferred to 4.2) commit together.**

### Task 4.2: Wire host commands + per-host lease owner + recovery assessment + expanded inspect view

**Files:**
- Modify: `src/hosts/claude-code/claude-code-host.ts`
- Modify: `src/cli/persistence-commands.ts` (`runView` expands)

- [ ] **Step 1:** In `claude-code-host.ts`:
  - Import the resume commands + `randomUUID` + `LeaseManager` + the workflows registry reference.
  - Generate `private readonly leaseOwnerId = randomUUID();` (or `${host}:${pid}:${uuid}` for readability).
  - Construct a `LeaseManager` over `this.persistence.runStore` and pass `leaseManager` + `leaseOwnerId` into the `WorkflowEngine` deps.
  - Keep a reference to the `WorkflowRegistry` (currently local `workflows`) as a field `this.workflows` so resume commands can resolve definitions.
  - In `recoverInterrupted({...})` pass `resolveDefinition: (wfId) => this.workflows.get(wfId)` so recovery attaches assessments.
  - In `dispatch` under `case 'workflow':` add before the run fallthrough:

```ts
        if (args[0] === 'resume-plan') return runResumePlanCommand(args.slice(1), this.resumeDeps());
        if (args[0] === 'resume') return runResumeCommand(args.slice(1), this.resumeDeps());
        if (args[0] === 'resolve-interruption') return runResolveInterruptionCommand(args.slice(1), this.resumeDeps());
```

  - Add:

```ts
  private resumeDeps(): ResumeCommandDeps {
    return { runStore: this.persistence.runStore, workflows: this.workflows, workflowEngine: this.workflowEngine, leaseOwnerId: this.leaseOwnerId };
  }
```

  - Update the `help` output: add `workflowResume`, `workflowResumePlan`, `workflowResolve` usage strings and safety notes:

```ts
            workflowResume:
              '/ai:workflow <resume-plan <id> | resume <id> [--access <mode>] | resolve-interruption <id> --write-outcome <applied|not-applied|unknown> [--evidence <text>]...>',
```
```ts
            resume: 'resume continues the SAME interrupted run from the next safe step; it is always explicit (startup never auto-resumes), lease-guarded (one resume at a time), and never re-runs an interrupted non-idempotent write (those require resolve-interruption or retry-from-start)',
```

- [ ] **Step 2:** In `persistence-commands.ts` `runView`, add resume-relevant fields:

```ts
    resumeAssessment: run.resumeAssessment,
    resumeFromStepId: run.resumeAssessment?.resumeFromStepId,
    requiresWriteAuthorization: run.resumeAssessment?.requiresWriteAuthorization,
    workflowDefinitionVersion: run.workflowDefinitionVersion,
    resumeAttempt: run.resumeAttempt,
    lease: run.lease ? { ownerId: run.lease.ownerId, expiresAt: run.lease.expiresAt } : undefined,
    resolution: run.resolution,
```

- [ ] **Step 3: Run** `tests/unit/cli-resume-command.test.ts` — expect PASS. Then `npm test`, `npx tsc -p tsconfig.json --noEmit`, `npm run lint:boundaries`.

- [ ] **Step 4: Commit.**

```bash
git add src/cli/resume-commands.ts src/hosts/claude-code/claude-code-host.ts src/cli/persistence-commands.ts tests/unit/cli-resume-command.test.ts
git commit -m "feat(host): add resume-plan, resume, and resolve-interruption commands

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Commit Group 5 — `test(workflows): cover crash resume, write safety, and execution leases`

### Task 5.1: Real-SQLite crash/resume integration tests (§23 scenarios A–E)

**Files:**
- Create: `tests/unit/resume-restart.integration.test.ts`

Mirror `persistence-restart.integration.test.ts` (temp dir + sqlite + `ClaudeCodeHost` + `FakeProcessRunner` + `CapableProvider`). The definition used for resume must be the **registered rescue** (so fingerprints match what recovery computes) OR a registered test workflow. Because `ClaudeCodeHost` registers built-in workflows only, seed runs for `workflowId: 'rescue'` and craft fingerprints via `computeWorkflowFingerprint(rescueWorkflow)`.

- [ ] **Step 1: Write the integration tests:**
  - **Scenario A (verify-execution crash → resumable):** seed a rescue run `status: running, currentStepId: verify-execution` with diagnose/propose completed, apply skipped, verify-execution running, and a correct fingerprint. Restart host → `inspect` shows `interrupted` + `resumeAssessment.status: 'resumable'` + `resumeFromStepId: 'verify-execution'`. `resume` → same id, completes, `resumeAttempt: 1`, apply not re-run.
  - **Scenario B (propose crash):** diagnose completed, propose running → resume restarts propose, diagnose preserved, later steps run.
  - **Scenario C (apply crash):** apply running + `write: true` → recovery marks `write-outcome-unknown`; `resume` → `{ ok: false, error: { code: 'WORKFLOW_REQUIRES_REVIEW' } }`; retry still available.
  - **Scenario D (apply completed, verify crash):** apply completed → resume from verify-execution, apply not re-run.
  - **Scenario E (double resume):** acquire the lease as another owner via the store, then `host.dispatch('workflow', ['resume', id])` → `{ ok: false, error: { code: 'WORKFLOW_ALREADY_ACTIVE' } }`.

- [ ] **Step 2: Run — iterate to green.** Fix any fingerprint-seeding mismatches (the seeded run's `workflowDefinitionFingerprint` must equal `computeWorkflowFingerprint(rescueWorkflow)`).

- [ ] **Step 3: Full suite** `npm test` — all green.

- [ ] **Step 4: Commit.**

```bash
git add tests/unit/resume-restart.integration.test.ts
git commit -m "test(workflows): crash/resume integration scenarios A-E on real SQLite

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 5.2: Backward-compatibility guard tests

**Files:**
- Modify/confirm: existing suites remain green; add explicit assertions where valuable.

- [ ] **Step 1:** Add a focused test asserting **retry lineage ≠ resume lineage**: retry produces a NEW `workflowRunId` with `retryOf` + `attempt+1`; resume keeps the SAME id + increments `resumeAttempt` (attempt unchanged). Put in `tests/unit/resume-execution.test.ts` or a new `tests/unit/resume-vs-retry.test.ts`.
- [ ] **Step 2:** Confirm `tests/unit/persistence-restart.integration.test.ts` (retry path) still green unchanged — do NOT modify it.
- [ ] **Step 3:** `npm test` (target: 403 baseline + all new tests, all green). Record the new total.
- [ ] **Step 4: Commit.**

```bash
git add tests/unit/resume-vs-retry.test.ts
git commit -m "test(workflows): assert resume and retry produce distinct lineage semantics

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Commit Group 6 — `docs(workflows): document safe workflow resume`

### Task 6.1: New `docs/workflow-resume.md`

- [ ] **Step 1:** Write `docs/workflow-resume.md` covering (each a short section): resume vs retry; resumability assessment + reason codes; safe/unsafe step categories + the rescue matrix; interrupted-write handling + `resolve-interruption`; workflow-definition fingerprinting; workspace fingerprinting; fresh authorization requirements; provider session strategy (`new-session` default + the strict reuse contract, unimplemented in V1); deterministic verification restart (fresh evidence, never merged); execution leases (single-host guard, 60s/20s defaults); manual write-outcome resolution; schema v1→v2 migration; known limitations. Include the three mandated verbatim statements:
  - `Resume is explicit; host startup never automatically continues workflow execution.`
  - `An interrupted non-idempotent write is not automatically resumable.`
  - `Completed durable steps are reused only when the workflow definition remains compatible.`
- [ ] **Step 2:** Append the **live runbook** (§24 scenarios 1–3) as a gated manual procedure (`INTEGRATION=1 LIVE_LLM=1`, disposable git repo + temp SQLite, kill/restart), clearly marked "not run in credential-free CI."

### Task 6.2: Update existing docs + version bump

- [ ] **Step 1:** `README.md` — add resume/resume-plan/resolve-interruption to the commands block and a one-line pointer to `docs/workflow-resume.md`; update the persistence safety note to mention resume as an explicit alternative to retry.
- [ ] **Step 2:** `docs/workflows.md` — add a "Resume vs retry" subsection and link.
- [ ] **Step 3:** `docs/task-persistence.md` — document schema v2 (lease columns, resume fields) and the v1→v2 migration guarantees.
- [ ] **Step 4:** `specs/001-multi-llm-orchestrator/` capability-matrix / spec — note resume capability + new statuses/error codes if those docs enumerate them.
- [ ] **Step 5:** `package.json` version `0.2.0` → `0.3.0`.
- [ ] **Step 6: Commit.**

```bash
git add docs/workflow-resume.md README.md docs/workflows.md docs/task-persistence.md specs package.json
git commit -m "docs(workflows): document safe mid-workflow resume and bump to 0.3.0

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

### Task 6.3: Final quality gate (§27)

- [ ] **Step 1:** `npm test` → all green (record total).
- [ ] **Step 2:** `npx tsc -p tsconfig.json --noEmit` → exit 0.
- [ ] **Step 3:** `npm run lint:boundaries` → 0 violations (core stays independent).
- [ ] **Step 4:** `npm run lint` → clean.
- [ ] **Step 5:** Secret scan (repo convention — redaction is enforced at storage; confirm no seeded fixtures contain secrets).
- [ ] **Step 6:** Confirm temp DBs/dirs are cleaned by each integration test's `afterEach`.
- [ ] **Step 7:** `git status` → working tree clean; `git log --oneline -6` → six reviewable commits present.

### Task 6.4: (Support) schema-v1 fixture

The migration test (Task 2.2) builds its v1 DB programmatically in-test (no binary fixture committed), satisfying "migration tests use a real version-1 fixture" without a checked-in `.db`. If a checked-in fixture is preferred by repo convention, generate `tests/support/fixtures/schema-v1.db` with a one-off script and reference it read-only (copy to a temp path before `migrate`, never migrate the committed file in place).

---

## Self-Review (run against the spec)

**Spec coverage map (section → task):**
- §1 resume≠retry → 3.3, 5.2 · §2 resume-planning layer → 1.4/1.5 · §3 V1 behavior → 3.3/5.1 · §4 eligibility model → 1.2/1.4 · §5 safety classification → 1.1 · §6 default rules → 1.4 · §7 rescue semantics → 3.1/5.1 · §8 definition versioning → 1.3/2.4 · §9 resume plan → 1.5 (+ re-validate in 3.3) · §10 explicit resume op → 3.3/4.1 · §11 concurrency/lease → 2.1/2.3 · §12 lease/heartbeat → 2.1/3.3 (heartbeat renew) · §13 authorization → 3.3 (RESUME_AUTHORIZATION_REQUIRED) · §14 provider session → 1.4 (`providerSessionReuseAllowed=false`), 1.5 (`new-session`) · §15 workspace fingerprint → 1.6 · §16 manual resolution → 1.7/4.1 · §17 verification evidence → 3.2 · §18 persistence changes → 2.1–2.4 · §19 status model → 1.1 (`resuming` added) · §20 failure model → 1.2 · §21 CLI surface → 4.1/4.2 · §22 TDD tests → every task · §23 integration → 5.1 · §24 live verification → 6.1 runbook (per user decision) · §25 backward compat → 5.2 + boundaries · §26 docs → 6.1/6.2 · §27 quality gate → 6.3 · §28 commits → six groups.

**Placeholder scan:** the only intentionally-sketched test bodies are the final write-auth case in `resume-execution.test.ts` (Task 3.3 Step 1) and the CLI/integration test bodies (Tasks 4.1, 5.1) — these are described precisely (inputs + exact expected codes/fields) and mirror an existing test file; fill them following the cited pattern.

**Type consistency:** `ResumeAssessment`, `WorkflowResumePlan`, `RunLease`, `ResumeHistoryEntry`, `WriteResolution`, `WorkspaceFingerprint` are defined once in `resume-types.ts` and imported everywhere. `resolveStepResumePolicy`, `computeWorkflowFingerprint`, `assessResume`, `buildResumePlan`, `resolveInterruptedWrite`, `LeaseManager` signatures are consistent across tasks. `PersistedWorkflowRun` gains its new fields in Task 2.1 (then used by 1.4/1.7/2.3/3.2). `WorkflowStatus`/`RunStatus` gain `resuming` in Task 1.1.

**Known limitations (document in §6.1):** provider-session reuse is never enabled in V1 (always new-session); single-host lease guard only (no concurrent workers); workspace fingerprint is git-HEAD+dirty only (no file-manifest hash); resume re-validates but does not re-check workspace fingerprint against a live probe inside `resume()` unless a probe is wired at the host (workspace comparison surfaced via assessment/inspect; enforcement is conservative — a changed workspace before an unexecuted write already routes through `requires-review`/authorization).
