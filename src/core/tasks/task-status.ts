import type { TaskStatus } from '../capabilities/types.js';
import type { OrchestratorError } from '../errors/orchestrator-error.js';
import type { OrchestratorResult } from '../results/result.js';
import type { CommonTask } from './common-task.js';
import type { NativeTask } from './native-task.js';

export type AnyTask = CommonTask | NativeTask;

/** In-memory, session-scoped task record (FR-035). */
export interface TaskRecord {
  task: AnyTask;
  status: TaskStatus;
  createdAt: number;
  queuedAt?: number;
  startedAt?: number;
  endedAt?: number;
  result?: OrchestratorResult;
  error?: OrchestratorError;
  /** Provider cancellation outcome, when the task was cancelled. */
  cancellation?: string;
}

/** Terminal statuses (no further transitions). */
export const TERMINAL_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>([
  'completed',
  'failed',
  'timed_out',
  'cancelled',
]);

/** Deterministic lifecycle: allowed next states for each status. */
export const VALID_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  created: ['validated'],
  validated: ['queued'],
  queued: ['running', 'cancelled'],
  running: ['completed', 'failed', 'timed_out', 'cancelled'],
  completed: [],
  failed: [],
  timed_out: [],
  cancelled: [],
};

export function isValidTransition(from: TaskStatus, to: TaskStatus): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}
