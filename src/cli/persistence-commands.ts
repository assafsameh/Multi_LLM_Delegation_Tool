import { randomUUID } from 'node:crypto';
import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import { ACCESS_MODES, type AccessMode, type ExecutionMode } from '../core/capabilities/types.js';
import type { PersistedWorkflowRun } from '../core/persistence/records.js';
import { assertRetryEligible } from '../core/persistence/retry.js';
import { runRetention, type RetentionPolicy } from '../core/persistence/retention.js';
import { redactForStorage } from '../core/persistence/serialization.js';
import type { WorkflowRunStore } from '../core/persistence/workflow-run-store.js';
import type { TaskStore } from '../core/tasks/task-store.js';
import type { WorkflowEngine } from '../core/workflows/workflow-engine.js';
import type { WorkflowResult } from '../core/workflows/workflow.js';

export interface PersistenceCommandDeps {
  runStore: WorkflowRunStore;
  taskStore: TaskStore;
  workflowEngine: WorkflowEngine;
  retention: RetentionPolicy;
}

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: OrchestratorErrorJSON };

function fail(e: unknown): Err {
  if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
  return {
    ok: false,
    error: new OrchestratorError('HOST_INTEGRATION_ERROR', e instanceof Error ? e.message : 'error').toJSON(),
  };
}

/** Operator-facing run view — safe fields only, redacted; no SQLite implementation detail. */
export function runView(run: PersistedWorkflowRun): Record<string, unknown> {
  const verification = (run.output as { verification?: unknown } | undefined)?.verification;
  const view = redactForStorage({
    workflowRunId: run.workflowRunId,
    workflowId: run.workflowId,
    provider: run.providerId,
    status: run.status,
    attempt: run.attempt,
    retryOf: run.retryOfWorkflowRunId,
    currentStep: run.currentStepId ?? run.steps[run.steps.length - 1]?.stepId,
    interruptionReason: run.interruptionReason,
    verification,
    steps: run.steps.map((s) => ({
      stepId: s.stepId,
      status: s.status,
      ...(s.interruptionReason ? { interruptionReason: s.interruptionReason } : {}),
    })),
    providerSessionMetadata: run.providerSessionMetadata,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    updatedAt: run.updatedAt,
    // Resume fields (Safe Mid-Workflow Resume V1).
    resumeAssessment: run.resumeAssessment,
    resumeFromStepId: run.resumeAssessment?.resumeFromStepId,
    requiresWriteAuthorization: run.resumeAssessment?.requiresWriteAuthorization,
    workflowDefinitionVersion: run.workflowDefinitionVersion,
    resumeAttempt: run.resumeAttempt,
    ...(run.lease ? { lease: { ownerId: run.lease.ownerId, expiresAt: run.lease.expiresAt } } : {}),
    ...(run.resolution ? { resolution: run.resolution } : {}),
  }) as Record<string, unknown>;
  // requiresWriteAuthorization is a boolean flag, not a secret; the redactor's key heuristic
  // (matches "authorization") would otherwise mask it. Re-attach the real value after redaction.
  view['requiresWriteAuthorization'] = run.resumeAssessment?.requiresWriteAuthorization;
  if (view['resumeAssessment'] && typeof view['resumeAssessment'] === 'object') {
    (view['resumeAssessment'] as Record<string, unknown>)['requiresWriteAuthorization'] =
      run.resumeAssessment?.requiresWriteAuthorization;
  }
  return view;
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** `/ai:workflow list [--status <s>] [--workflow <id>]` */
export function runWorkflowListCommand(
  argv: string[],
  runStore: WorkflowRunStore,
): Ok<{ runs: Record<string, unknown>[] }> | Err {
  try {
    const status = flag(argv, '--status');
    const workflowId = flag(argv, '--workflow');
    const runs = runStore.listRuns({
      ...(status ? { status: status as PersistedWorkflowRun['status'] } : {}),
      ...(workflowId ? { workflowId } : {}),
    });
    return { ok: true, runs: runs.map(runView) };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:workflow inspect <workflowRunId>` */
export function runWorkflowInspectCommand(
  argv: string[],
  runStore: WorkflowRunStore,
): Ok<{ run: Record<string, unknown> }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const run = runStore.getRun(id);
    if (!run) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    return { ok: true, run: runView(run) };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:workflow retry <workflowRunId> [--access <mode>]` — new linked run from the start. */
export async function runWorkflowRetryCommand(
  argv: string[],
  deps: PersistenceCommandDeps,
): Promise<Ok<{ result: WorkflowResult }> | Err> {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const original = deps.runStore.getRun(id);
    if (!original) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    assertRetryEligible(original);

    const access = flag(argv, '--access');
    if (access !== undefined && !(ACCESS_MODES as readonly string[]).includes(access)) {
      throw new OrchestratorError('INVALID_TASK', `Invalid --access '${access}'`);
    }
    if (!original.providerId) {
      throw new OrchestratorError('INVALID_TASK', `Run '${id}' has no provider to retry`);
    }

    const input = (original.input ?? {}) as {
      objective?: string;
      executionMode?: ExecutionMode;
      timeoutMs?: number;
      verification?: unknown;
    };
    const result = await deps.workflowEngine.run({
      workflowId: original.workflowId,
      providerId: original.providerId,
      objective: input.objective ?? '',
      // Write authorization is NOT inherited — read-only unless explicitly re-supplied.
      accessMode: (access as AccessMode | undefined) ?? 'read-only',
      ...(input.executionMode ? { executionMode: input.executionMode } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.verification !== undefined
        ? { verification: input.verification as never }
        : {}),
      workflowRunId: randomUUID(),
      attempt: original.attempt + 1,
      retryOfWorkflowRunId: original.workflowRunId,
    });
    return { ok: true, result };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:task list` — persisted task metadata (secret-free). */
export function runTaskListCommand(taskStore: TaskStore): Ok<{ tasks: Record<string, unknown>[] }> | Err {
  try {
    const tasks = taskStore.list().map((r) =>
      redactForStorage({
        taskId: r.task.id,
        kind: r.task.kind,
        provider: r.task.providerId,
        status: r.status,
        workflowRunId: r.workflowRunId,
        interruptionReason: r.interruptionReason,
        createdAt: r.createdAt,
        startedAt: r.startedAt,
        completedAt: r.endedAt,
      }),
    );
    return { ok: true, tasks };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:task inspect <taskId>` */
export function runTaskInspectCommand(argv: string[], taskStore: TaskStore): Ok<{ task: Record<string, unknown> }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <taskId>');
    const r = taskStore.get(id);
    if (!r) throw new OrchestratorError('TASK_NOT_FOUND', `Unknown task '${id}'`);
    return {
      ok: true,
      task: redactForStorage({
        taskId: r.task.id,
        kind: r.task.kind,
        provider: r.task.providerId,
        status: r.status,
        workflowRunId: r.workflowRunId,
        interruptionReason: r.interruptionReason,
        cancellation: r.cancellation,
        error: r.error?.toJSON(),
        createdAt: r.createdAt,
        startedAt: r.startedAt,
        completedAt: r.endedAt,
      }),
    };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:task cleanup` — applies the retention policy to terminal historical runs. */
export function runTaskCleanupCommand(deps: PersistenceCommandDeps): Ok<{ deleted: string[] }> | Err {
  try {
    return { ok: true, deleted: runRetention(deps.runStore, deps.retention) };
  } catch (e) {
    return fail(e);
  }
}
