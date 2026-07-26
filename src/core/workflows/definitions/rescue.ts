import type { WorkflowDefinition } from '../workflow.js';

/**
 * Rescue: hand a difficult problem to a provider for independent investigation and,
 * when explicitly authorized, remediation — then verify. Provider-agnostic: the `apply`
 * step resolves a write-capable native capability (e.g. `apply-diff`) from whatever the
 * selected provider actually offers; it is skipped transparently when none exists. No
 * provider-name branching. Default read-only; write requires explicit authorization.
 */
export const rescueWorkflow: WorkflowDefinition = {
  id: 'rescue',
  description: 'Diagnose a problem, propose a fix, optionally apply it (with authorization), and verify.',
  defaultAccessMode: 'read-only',
  version: 1,
  steps: [
    {
      id: 'diagnose',
      capabilityType: 'common',
      capabilityId: 'delegate',
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
      prepare: (ctx) => ({
        objective: `Investigate and diagnose the following problem. Read-only: do not modify anything.\n\n${ctx.objective}`,
      }),
      interpret: (result, ctx) => {
        ctx.data.diagnosis = result.summary ?? '';
      },
    },
    {
      id: 'propose',
      capabilityType: 'common',
      capabilityId: 'delegate',
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
      prepare: (ctx) => ({
        objective: `Propose a concrete remediation (plan or patch) for the problem, given the diagnosis. Read-only.\n\nDiagnosis:\n${ctx.data.diagnosis ?? ''}\n\nProblem:\n${ctx.objective}`,
      }),
      interpret: (result, ctx) => {
        ctx.data.proposal = result.summary ?? '';
      },
    },
    {
      id: 'apply',
      capabilityType: 'native',
      capabilityId: 'apply-diff',
      optional: true,
      accessMode: 'workspace-write',
      resume: { resumability: 'manual-review', idempotency: 'non-idempotent', writeBehavior: 'workspace-write' },
      // Resolve a real write/apply capability the provider actually offers (by id, not name).
      // Prefer a session-coupled apply (same provider session as propose) when advertised.
      resolveCapability: (available) =>
        available.native.includes('session-apply')
          ? { capabilityType: 'native', capabilityId: 'session-apply' }
          : available.native.includes('apply-diff')
            ? { capabilityType: 'native', capabilityId: 'apply-diff' }
            : undefined,
      prepare: (ctx) => ({
        input: {},
        objective: `Apply the proposed fix.\n\n${ctx.data.proposal ?? ''}`,
      }),
      interpret: (result, ctx) => {
        ctx.data.applied = result.summary ?? '';
      },
    },
    {
      // Deterministic: runs configured/detected checks. Sets ctx.data.verification purely
      // from command evidence — never from an LLM opinion.
      id: 'verify-execution',
      kind: 'verification',
      capabilityType: 'native',
      capabilityId: 'verify-execution',
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
    },
    {
      // Advisory: interprets diagnosis + evidence. It CANNOT change ctx.data.verification
      // (already set deterministically) and cannot upgrade a not-verified/partial result.
      id: 'verify-review',
      capabilityType: 'common',
      capabilityId: 'review',
      resume: { resumability: 'restartable', idempotency: 'idempotent', writeBehavior: 'read-only' },
      prepare: (ctx) => ({
        objective: `Review whether the problem is resolved. Deterministic verification already ran and its verdict is authoritative: '${String(ctx.data.verification)}' (outcome: ${((ctx.data.verificationEvidence as { overallOutcome?: string } | undefined)?.overallOutcome) ?? 'n/a'}). Report only evidenced outcomes — do not claim success beyond the deterministic verdict.\n\nProblem:\n${ctx.objective}`,
      }),
      interpret: (result, ctx) => {
        // Advisory only — must NOT set or upgrade ctx.data.verification.
        ctx.data.reviewNote = result.summary ?? '';
      },
    },
  ],
};
