import type { TaskStore } from '../tasks/task-store.js';
import { TERMINAL_STATUSES } from '../tasks/task-status.js';
import { TERMINAL_RUN_STATUSES, type PersistedWorkflowRun } from './records.js';
import { isoAt } from './serialization.js';
import type { WorkflowRunStore } from './workflow-run-store.js';
import { assessResume } from '../workflows/resume/resume-assessment.js';

export interface RecoverySummary {
  runsRecovered: string[];
  tasksRecovered: string[];
}

export interface RecoveryDeps {
  runStore: WorkflowRunStore;
  /** Optional live/persisted task store; when present, non-terminal tasks are recovered too. */
  taskStore?: TaskStore;
  now?: () => number;
  /** Optional: resolve a workflow definition by id so recovery can attach a resume assessment. */
  resolveDefinition?: (workflowId: string) => import('../workflows/workflow.js').WorkflowDefinition | undefined;
}

/**
 * Startup recovery (Durable Task Persistence V1). Non-terminal workflow runs and tasks are
 * classified `interrupted` — execution stopped being observable because the host lifecycle
 * ended before a durable terminal result was recorded. Completed steps, outputs, verification
 * evidence, provider session metadata, and timestamps are preserved. A running WRITE step
 * becomes `write-outcome-unknown` (the outcome of the write is genuinely unknown). This does
 * NOT resume execution, reconnect to, or kill any process — it only reclassifies durable state.
 * Idempotent: already-`interrupted` and terminal records are left untouched.
 */
export function recoverInterrupted(deps: RecoveryDeps): RecoverySummary {
  const now = deps.now ?? Date.now;
  const runsRecovered: string[] = [];
  const tasksRecovered: string[] = [];

  for (const run of deps.runStore.listRuns()) {
    if (TERMINAL_RUN_STATUSES.has(run.status) || run.status === 'interrupted') continue;
    const interrupted = interruptRun(run, isoAt(now()));
    if (deps.resolveDefinition) {
      const def = deps.resolveDefinition(interrupted.workflowId);
      if (def) interrupted.resumeAssessment = assessResume(interrupted, def, { now });
    }
    deps.runStore.updateRun(interrupted);
    runsRecovered.push(run.workflowRunId);
  }

  if (deps.taskStore) {
    for (const record of deps.taskStore.list()) {
      if (TERMINAL_STATUSES.has(record.status)) continue;
      deps.taskStore.set({ ...record, status: 'interrupted', interruptionReason: 'host-restarted' });
      tasksRecovered.push(record.task.id);
    }
  }

  return { runsRecovered, tasksRecovered };
}

function interruptRun(run: PersistedWorkflowRun, at: string): PersistedWorkflowRun {
  return {
    ...run,
    status: 'interrupted',
    interruptionReason: 'host-restarted',
    updatedAt: at,
    steps: run.steps.map((step) =>
      step.status === 'running'
        ? {
            ...step,
            status: 'interrupted',
            interruptionReason: step.write === true ? 'write-outcome-unknown' : 'host-restarted',
            completedAt: at,
          }
        : step,
    ),
  };
}
