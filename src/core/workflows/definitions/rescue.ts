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
  steps: [
    {
      id: 'diagnose',
      capabilityType: 'common',
      capabilityId: 'delegate',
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
      // Resolve a real write/apply capability the provider actually offers (by id, not name).
      resolveCapability: (available) =>
        available.native.includes('apply-diff')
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
      id: 'verify',
      capabilityType: 'common',
      capabilityId: 'review',
      prepare: (ctx) => ({
        objective: `Review the current state and report whether the problem is resolved. Report only evidenced outcomes — do not fabricate success.\n\nProblem:\n${ctx.objective}`,
      }),
      interpret: (result, ctx) => {
        ctx.data.verificationReview = result.summary ?? '';
        // Evidence-aware: V1 gathers NO deterministic test evidence, so we never claim
        // 'verified' from an LLM opinion alone. A real change applied ⇒ 'partially-verified';
        // proposal-only (apply skipped) ⇒ 'not-verified'. 'verified' requires deterministic
        // evidence a future step would supply (e.g. ctx.data.testEvidence === 'passed').
        const applied = typeof ctx.data.applied === 'string' && (ctx.data.applied as string).length > 0;
        ctx.data.verification =
          ctx.data.testEvidence === 'passed'
            ? 'verified'
            : applied
              ? 'partially-verified'
              : 'not-verified';
      },
    },
  ],
};
