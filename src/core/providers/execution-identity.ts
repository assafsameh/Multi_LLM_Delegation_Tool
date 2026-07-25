import { randomUUID } from 'node:crypto';
import type { ExecutionIdentity } from '../results/result.js';

export interface BuildExecutionIdentityParams {
  host: string;
  primaryAgent: string;
  provider: string;
  /** True ⇒ the provider invocation reuses the primary agent's session. */
  reusesPrimarySession?: boolean;
  executionToken?: string;
}

/**
 * Builds the identity of a provider invocation and decides whether it is a genuinely
 * independent execution (FR-019). A same-model invocation is only "not independent"
 * when it reuses the primary agent's session.
 */
export function buildExecutionIdentity(params: BuildExecutionIdentityParams): ExecutionIdentity {
  const sameModel = params.provider === params.primaryAgent;
  const independent = !(sameModel && params.reusesPrimarySession === true);
  return {
    host: params.host,
    primaryAgent: params.primaryAgent,
    provider: params.provider,
    executionToken: params.executionToken ?? randomUUID(),
    independent,
  };
}
