import { describe, it, expect } from 'vitest';
import {
  classifyVerification,
  computeOverallOutcome,
  type VerificationCommandResult,
  type VerificationEvidence,
} from '../../src/core/verification/evidence.js';

const cmd = (
  command: string,
  outcome: VerificationCommandResult['outcome'],
): VerificationCommandResult => ({ command, workingDirectory: '/ws', outcome });

function evidence(
  commandResults: VerificationCommandResult[],
  attempted = commandResults.length > 0,
): VerificationEvidence {
  return {
    attempted,
    commandSource: attempted ? 'explicit' : 'none',
    commands: commandResults,
    overallOutcome: computeOverallOutcome(commandResults),
  };
}

describe('computeOverallOutcome', () => {
  it('is not_run for no commands', () => {
    expect(computeOverallOutcome([])).toBe('not_run');
  });
  it('is passed when all pass', () => {
    expect(computeOverallOutcome([cmd('a', 'passed'), cmd('b', 'passed')])).toBe('passed');
  });
  it('is failed when any fails (highest precedence)', () => {
    expect(computeOverallOutcome([cmd('a', 'passed'), cmd('b', 'failed')])).toBe('failed');
  });
  it('is inconclusive when some pass and some did not run', () => {
    expect(computeOverallOutcome([cmd('a', 'passed'), cmd('b', 'not_run')])).toBe('inconclusive');
  });
  it('is timed_out when a command timed out and none failed', () => {
    expect(computeOverallOutcome([cmd('a', 'passed'), cmd('b', 'timed_out')])).toBe('timed_out');
  });
});

describe('classifyVerification', () => {
  it('not-verified when nothing was attempted', () => {
    expect(classifyVerification(evidence([], false))).toBe('not-verified');
  });
  it('verified only when all required commands passed', () => {
    expect(classifyVerification(evidence([cmd('a', 'passed'), cmd('b', 'passed')]))).toBe('verified');
  });
  it('not-verified when a required command failed', () => {
    expect(classifyVerification(evidence([cmd('a', 'passed'), cmd('b', 'failed')]))).toBe('not-verified');
  });
  it('not-verified when a command was cancelled', () => {
    expect(classifyVerification(evidence([cmd('a', 'cancelled')]))).toBe('not-verified');
  });
  it('partially-verified when some passed and some did not run', () => {
    expect(classifyVerification(evidence([cmd('a', 'passed'), cmd('b', 'not_run')]))).toBe('partially-verified');
  });
  it('partially-verified on timeout after at least one passed', () => {
    expect(classifyVerification(evidence([cmd('a', 'passed'), cmd('b', 'timed_out')]))).toBe('partially-verified');
  });
  it('not-verified on timeout when nothing passed', () => {
    expect(classifyVerification(evidence([cmd('a', 'timed_out')]))).toBe('not-verified');
  });
});
