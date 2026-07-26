import type { PersistedWorkflowRun, RunStatus } from './records.js';

export interface RunFilter {
  status?: RunStatus;
  workflowId?: string;
}

/**
 * Durable storage abstraction for workflow runs. Synchronous to match the existing
 * `TaskStore` convention and better-sqlite3 (which is synchronous). A durable SQLite
 * implementation lives in the outer persistence layer; this in-memory one is the
 * default for tests and lightweight execution.
 */
export interface WorkflowRunStore {
  createRun(run: PersistedWorkflowRun): void;
  updateRun(run: PersistedWorkflowRun): void;
  getRun(workflowRunId: string): PersistedWorkflowRun | undefined;
  listRuns(filter?: RunFilter): PersistedWorkflowRun[];
  deleteRun(workflowRunId: string): void;
}

function clone(run: PersistedWorkflowRun): PersistedWorkflowRun {
  return structuredClone(run);
}

export class InMemoryWorkflowRunStore implements WorkflowRunStore {
  private readonly runs = new Map<string, PersistedWorkflowRun>();

  createRun(run: PersistedWorkflowRun): void {
    this.runs.set(run.workflowRunId, clone(run));
  }

  updateRun(run: PersistedWorkflowRun): void {
    this.runs.set(run.workflowRunId, clone(run));
  }

  getRun(workflowRunId: string): PersistedWorkflowRun | undefined {
    const found = this.runs.get(workflowRunId);
    return found ? clone(found) : undefined;
  }

  listRuns(filter?: RunFilter): PersistedWorkflowRun[] {
    let out = [...this.runs.values()];
    if (filter?.status !== undefined) out = out.filter((r) => r.status === filter.status);
    if (filter?.workflowId !== undefined) out = out.filter((r) => r.workflowId === filter.workflowId);
    return out.map(clone);
  }

  deleteRun(workflowRunId: string): void {
    this.runs.delete(workflowRunId);
  }
}
