import { OrchestratorError } from '../../errors/orchestrator-error.js';
import { isoAt } from '../../persistence/serialization.js';
import type { PersistedWorkflowRun, PersistedWorkflowStep } from '../../persistence/records.js';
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

  const steps = run.steps.map((s): PersistedWorkflowStep => {
    if (s !== target) return s;
    if (input.writeOutcome === 'applied') {
      // Reconstruct omitting interruptionReason to satisfy exactOptionalPropertyTypes.
      const { interruptionReason: _drop, ...rest } = s;
      return { ...rest, status: 'completed', summary: 'completed-by-recovery', completedAt: at };
    }
    if (input.writeOutcome === 'not-applied') {
      const { interruptionReason: _drop, ...rest } = s;
      return { ...rest, status: 'skipped', summary: 'not-applied (operator)', completedAt: at };
    }
    return s; // unknown: unchanged
  });

  return { ...run, steps, resolution, updatedAt: at };
}
