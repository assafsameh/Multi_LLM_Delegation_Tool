import { randomUUID } from 'node:crypto';
import { buildContext, type RawContext } from '../context/context-builder.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import { buildExecutionIdentity } from '../providers/execution-identity.js';
import { ProviderRouter } from '../providers/provider-router.js';
import { withRetry } from '../providers/retry-policy.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';
import type { CommonCapabilityRequest } from '../providers/provider.js';
import { normalizeResult } from '../results/result-normalizer.js';
import type { ExecutionIdentity, OrchestratorResult } from '../results/result.js';
import type { OrchestratorConfig } from '../config/config-schema.js';
import { TaskManager, type TaskJob } from '../tasks/task-manager.js';
import type { CommonTask } from '../tasks/common-task.js';
import { resolveTimeout } from '../tasks/timeout.js';
import { assertAccessAllowed, isWriteAccess, resolveAccessMode } from './access-policy.js';
import { getCommonCapability } from './capability-registry.js';
import type { AccessMode, CommonCapabilityId, ExecutionMode } from './types.js';

export interface CommonEngineOptions {
  host: string;
  primaryAgent: string;
  router?: ProviderRouter;
  taskManager?: TaskManager;
  config?: OrchestratorConfig;
}

export interface RunCommonParams {
  type: CommonCapabilityId;
  providerId: string;
  objective: string;
  context?: RawContext;
  executionMode?: ExecutionMode;
  accessMode?: AccessMode;
  timeoutMs?: number;
  reusesPrimarySession?: boolean;
  taskId?: string;
  workflowRunId?: string;
}

/**
 * Orchestrates a common capability end-to-end (US1/US2). Validation (access,
 * independence) and context redaction happen before submission; execution, timeout,
 * concurrency and lifecycle are owned by the TaskManager (US5).
 */
export class CommonCapabilityEngine {
  private readonly router: ProviderRouter;
  private readonly taskManager: TaskManager;

  constructor(
    private readonly registry: ProviderRegistry,
    private readonly options: CommonEngineOptions,
  ) {
    this.router = options.router ?? new ProviderRouter();
    this.taskManager = options.taskManager ?? new TaskManager();
  }

  async run(params: RunCommonParams): Promise<OrchestratorResult> {
    const def = getCommonCapability(params.type);
    const accessMode = resolveAccessMode(def, params.accessMode);
    assertAccessAllowed(def, accessMode);

    const provider = this.registry.require(params.providerId);

    const execution = buildExecutionIdentity({
      host: this.options.host,
      primaryAgent: this.options.primaryAgent,
      provider: params.providerId,
      ...(params.reusesPrimarySession !== undefined
        ? { reusesPrimarySession: params.reusesPrimarySession }
        : {}),
    });
    if (def.assertsIndependence && !execution.independent) {
      throw new OrchestratorError(
        'INDEPENDENT_EXECUTION_UNAVAILABLE',
        `Capability '${def.id}' requires an independent invocation of provider '${params.providerId}'`,
      );
    }

    const context = buildContext(params.objective, params.context ?? {});
    const executionMode: ExecutionMode = params.executionMode ?? 'foreground';
    const timeoutMs = resolveTimeout({
      executionMode,
      taskTimeoutMs: params.timeoutMs,
      providerTimeoutMs: this.providerTimeout(params.providerId),
      globalTimeoutMs: this.globalTimeout(executionMode),
    });

    const taskId = params.taskId ?? randomUUID();
    const task: CommonTask = {
      id: taskId,
      kind: 'common',
      type: params.type,
      providerId: params.providerId,
      objective: context.objective,
      context,
      executionMode,
      accessMode,
      timeoutMs,
    };
    const req: CommonCapabilityRequest = {
      taskId,
      type: params.type,
      providerId: params.providerId,
      objective: context.objective,
      context,
      executionMode,
      accessMode,
      timeoutMs,
      ...(params.workflowRunId !== undefined ? { workflowRunId: params.workflowRunId } : {}),
    };

    const write = isWriteAccess(accessMode);
    const execute = async (signal: AbortSignal): Promise<OrchestratorResult> => {
      req.signal = signal;
      const start = Date.now();
      const response = await withRetry(() => this.router.dispatchCommon(provider, req), { write });
      return normalizeResult({
        taskId,
        provider: params.providerId,
        capabilityType: 'common',
        capabilityId: params.type,
        status: 'completed',
        response,
        execution,
        durationMs: Date.now() - start,
      });
    };

    const job: TaskJob = {
      task,
      timeoutMs,
      execute,
      ...(provider.cancel ? { cancel: () => provider.cancel!(taskId) } : {}),
    };

    const record = this.taskManager.submit(job);
    if (executionMode === 'background') {
      return submissionEnvelope(taskId, params.providerId, 'common', params.type, record.status, execution);
    }
    const done = await this.taskManager.waitFor(taskId);
    if (done.error) throw done.error;
    return done.result!;
  }

  private providerTimeout(providerId: string): number | undefined {
    return this.options.config?.providers[providerId]?.timeoutMs;
  }

  private globalTimeout(mode: ExecutionMode): number | undefined {
    const t = this.options.config?.timeouts;
    if (!t) return undefined;
    return mode === 'background' ? t.backgroundMs : t.foregroundMs;
  }
}

export function submissionEnvelope(
  taskId: string,
  provider: string,
  capabilityType: 'common' | 'native',
  capabilityId: string,
  status: OrchestratorResult['status'],
  execution: ExecutionIdentity,
): OrchestratorResult {
  return {
    taskId,
    provider,
    capabilityType,
    capabilityId,
    status,
    metadata: { execution, durationMs: 0, advisory: true },
  };
}
