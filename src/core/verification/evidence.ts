export type CommandOutcome = 'passed' | 'failed' | 'timed_out' | 'cancelled' | 'not_run';

export type OverallOutcome =
  | 'passed'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'not_run'
  | 'inconclusive';

export type CommandSource = 'explicit' | 'project-config' | 'detected' | 'none';

/** Deterministic verification levels (evidence-backed, never from LLM judgment). */
export type VerificationLevel = 'not-verified' | 'partially-verified' | 'verified';

export interface VerificationCommandResult {
  command: string;
  workingDirectory: string;
  exitCode?: number;
  outcome: CommandOutcome;
  stdoutSummary?: string;
  stderrSummary?: string;
  durationMs?: number;
}

export interface VerificationEvidence {
  attempted: boolean;
  commandSource: CommandSource;
  commands: VerificationCommandResult[];
  overallOutcome: OverallOutcome;
  reason?: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
}

/** Deterministically reduces per-command outcomes to a single overall outcome. */
export function computeOverallOutcome(results: VerificationCommandResult[]): OverallOutcome {
  if (results.length === 0) return 'not_run';
  const outcomes = results.map((r) => r.outcome);
  if (outcomes.includes('failed')) return 'failed';
  if (outcomes.includes('cancelled')) return 'cancelled';
  if (outcomes.includes('timed_out')) return 'timed_out';
  if (outcomes.every((o) => o === 'passed')) return 'passed';
  if (outcomes.every((o) => o === 'not_run')) return 'not_run';
  return 'inconclusive'; // mix of passed + not_run
}

/**
 * Classifies verification purely from deterministic evidence. An LLM response can never
 * independently produce 'verified' — this function only reads command evidence.
 */
export function classifyVerification(evidence: VerificationEvidence): VerificationLevel {
  if (!evidence.attempted) return 'not-verified';
  const anyPassed = evidence.commands.some((c) => c.outcome === 'passed');
  switch (evidence.overallOutcome) {
    case 'passed':
      return 'verified';
    case 'failed':
    case 'cancelled':
    case 'not_run':
      return 'not-verified';
    case 'timed_out':
      return anyPassed ? 'partially-verified' : 'not-verified';
    case 'inconclusive':
      return 'partially-verified';
  }
}
