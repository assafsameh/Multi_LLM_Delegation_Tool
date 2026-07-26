import type {
  PersistedWorkflowRun,
  PersistedWorkflowStep,
  RunStatus,
} from '../../src/core/persistence/records.js';

let seq = 0;

export function makeRun(overrides: Partial<PersistedWorkflowRun> = {}): PersistedWorkflowRun {
  const id = overrides.workflowRunId ?? `run-${++seq}`;
  const now = '2026-07-26T00:00:00.000Z';
  return {
    workflowRunId: id,
    workflowId: 'rescue',
    providerId: 'codex',
    status: 'completed' as RunStatus,
    input: { objective: 'fix it', accessMode: 'read-only' },
    steps: [],
    attempt: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function makeStep(overrides: Partial<PersistedWorkflowStep> = {}): PersistedWorkflowStep {
  return { stepId: 'diagnose', status: 'completed', attempt: 1, ...overrides };
}
