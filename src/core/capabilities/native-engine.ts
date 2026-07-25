import { randomUUID } from 'node:crypto';
import { prepareNativeContext } from '../context/native-context-adapter.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import { buildExecutionIdentity } from '../providers/execution-identity.js';
import { NativeDispatcher, type NativeExecContext } from '../providers/native-dispatcher.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';
import type { NativeCapabilityRequest } from '../providers/provider.js';
import { withRetry } from '../providers/retry-policy.js';
import { normalizeResult } from '../results/result-normalizer.js';
import type { OrchestratorResult } from '../results/result.js';
import type { OrchestratorConfig } from '../config/config-schema.js';
import { TaskManager, type TaskJob } from '../tasks/task-manager.js';
import type { NativeTask } from '../tasks/native-task.js';
import { resolveTimeout } from '../tasks/timeout.js';
import { isWriteAccess } from './access-policy.js';
import { submissionEnvelope } from './common-engine.js';
import type { ExecutionMode } from './types.js';

export interface NativeEngineOptions {
  host: string;
  primaryAgent: string;
  config?: OrchestratorConfig;
  taskManager?: TaskManager;
}

export interface RunNativeParams {
  providerId: string;
  capabilityId: string;
  input?: unknown;
  executionMode?: ExecutionMode;
  nativeContext?: unknown;
  allowWrite?: boolean;
  allowUnredacted?: boolean;
  execContext?: NativeExecContext;
  reusesPrimarySession?: boolean;
  timeoutMs?: number;
  taskId?: string;
  workflowRunId?: string;
}

/**
 * Executes a provider-native capability end-to-end (US4), submitted through the
 * TaskManager (US5). Validation and the native-context redaction boundary run before
 * submission; the common envelope preserves native richness (FR-021).
 */
export class NativeCapabilityEngine {
  private readonly dispatcher: NativeDispatcher;
  private readonly taskManager: TaskManager;

  constructor(
    registry: ProviderRegistry,
    private readonly options: NativeEngineOptions,
  ) {
    this.dispatcher = new NativeDispatcher(registry, options.config);
    this.taskManager = options.taskManager ?? new TaskManager();
  }

  async run(params: RunNativeParams): Promise<OrchestratorResult> {
    const { provider, descriptor, input } = await this.dispatcher.validate({
      providerId: params.providerId,
      capabilityId: params.capabilityId,
      input: params.input,
      ...(params.allowWrite !== undefined ? { allowWrite: params.allowWrite } : {}),
      ...(params.execContext ? { execContext: params.execContext } : {}),
    });

    if (!provider.executeNative) {
      throw new OrchestratorError(
        'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED',
        `Provider '${params.providerId}' cannot execute native capabilities`,
      );
    }

    let preparedContext: unknown;
    if (params.nativeContext !== undefined) {
      preparedContext = prepareNativeContext(descriptor, params.nativeContext, {
        ...(params.allowUnredacted !== undefined ? { allowUnredacted: params.allowUnredacted } : {}),
      }).payload;
    }

    const executionMode: ExecutionMode = params.executionMode ?? 'foreground';
    const execution = buildExecutionIdentity({
      host: this.options.host,
      primaryAgent: this.options.primaryAgent,
      provider: params.providerId,
      ...(params.reusesPrimarySession !== undefined
        ? { reusesPrimarySession: params.reusesPrimarySession }
        : {}),
    });

    const timeoutMs = resolveTimeout({
      executionMode,
      taskTimeoutMs: params.timeoutMs,
      providerTimeoutMs: this.capabilityTimeout(params.providerId, params.capabilityId),
      globalTimeoutMs: this.globalTimeout(executionMode),
    });

    const taskId = params.taskId ?? randomUUID();
    const task: NativeTask = {
      id: taskId,
      kind: 'native',
      providerId: params.providerId,
      capabilityId: params.capabilityId,
      input,
      executionMode,
      timeoutMs,
    };
    const req: NativeCapabilityRequest = {
      taskId,
      providerId: params.providerId,
      capabilityId: params.capabilityId,
      input,
      ...(preparedContext !== undefined ? { context: preparedContext } : {}),
      executionMode,
      timeoutMs,
      ...(params.workflowRunId !== undefined ? { workflowRunId: params.workflowRunId } : {}),
    };

    const executeNative = provider.executeNative.bind(provider);
    const write = isWriteAccess(descriptor.accessMode);
    const execute = async (signal: AbortSignal): Promise<OrchestratorResult> => {
      req.signal = signal;
      const start = Date.now();
      const response = await withRetry(() => executeNative(req), { write });
      return normalizeResult({
        taskId,
        provider: params.providerId,
        capabilityType: 'native',
        capabilityId: params.capabilityId,
        status: 'completed',
        response,
        execution,
        durationMs: Date.now() - start,
      });
    };

    const canCancel = descriptor.supportsCancellation && provider.cancel;
    const job: TaskJob = {
      task,
      timeoutMs,
      execute,
      ...(canCancel ? { cancel: () => provider.cancel!(taskId) } : {}),
    };

    const record = this.taskManager.submit(job);
    if (executionMode === 'background') {
      return submissionEnvelope(
        taskId,
        params.providerId,
        'native',
        params.capabilityId,
        record.status,
        execution,
      );
    }
    const done = await this.taskManager.waitFor(taskId);
    if (done.error) throw done.error;
    return done.result!;
  }

  private capabilityTimeout(providerId: string, capabilityId: string): number | undefined {
    const cfg = this.options.config;
    return (
      cfg?.nativeCapabilities?.[providerId]?.[capabilityId]?.timeoutMs ??
      cfg?.providers[providerId]?.timeoutMs
    );
  }

  private globalTimeout(mode: ExecutionMode): number | undefined {
    const t = this.options.config?.timeouts;
    if (!t) return undefined;
    return mode === 'background' ? t.backgroundMs : t.foregroundMs;
  }
}
