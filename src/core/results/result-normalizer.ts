import type { CapabilityType, TaskStatus } from '../capabilities/types.js';
import type { ProviderResponse } from '../providers/provider.js';
import type { ExecutionIdentity, OrchestratorResult } from './result.js';

export interface NormalizeParams {
  taskId: string;
  provider: string;
  capabilityType: CapabilityType;
  capabilityId: string;
  status: TaskStatus;
  response: ProviderResponse;
  execution: ExecutionIdentity;
  durationMs: number;
  retries?: number;
}

/**
 * Builds the common result envelope from a provider response. Common findings are
 * carried through; native payloads and richer provider status are preserved rather
 * than destructively normalized (FR-021).
 */
export function normalizeResult(params: NormalizeParams): OrchestratorResult {
  const { response } = params;

  const result: OrchestratorResult = {
    taskId: params.taskId,
    provider: params.provider,
    capabilityType: params.capabilityType,
    capabilityId: params.capabilityId,
    status: params.status,
    metadata: {
      execution: params.execution,
      durationMs: params.durationMs,
      advisory: true,
      ...(response.providerStatus !== undefined
        ? { providerStatus: response.providerStatus }
        : {}),
      ...(params.retries !== undefined ? { retries: params.retries } : {}),
    },
  };

  if (response.summary !== undefined) result.summary = response.summary;
  if (response.findings !== undefined) result.findings = response.findings;
  if (response.nativeResult !== undefined) result.nativeResult = response.nativeResult;

  return result;
}
