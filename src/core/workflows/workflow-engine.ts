import { randomUUID } from 'node:crypto';
import { isWriteAccess } from '../capabilities/access-policy.js';
import type { CapabilityDiscovery } from '../capabilities/capability-discovery.js';
import type { CommonCapabilityEngine } from '../capabilities/common-engine.js';
import type { NativeCapabilityEngine } from '../capabilities/native-engine.js';
import type { AccessMode, CapabilityType, CommonCapabilityId } from '../capabilities/types.js';
import { OrchestratorError } from '../errors/orchestrator-error.js';
import { buildExecutionIdentity } from '../providers/execution-identity.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';
import type { OrchestratorResult } from '../results/result.js';
import type { TaskManager } from '../tasks/task-manager.js';
import { resolveTimeout } from '../tasks/timeout.js';
import type { WorkflowRegistry } from './workflow-registry.js';
import type {
  SkipReason,
  StepResult,
  WorkflowContext,
  WorkflowRequest,
  WorkflowResult,
  WorkflowStatus,
  WorkflowStep,
} from './workflow.js';

export interface WorkflowEngineDeps {
  workflows: WorkflowRegistry;
  providers: ProviderRegistry;
  discovery: CapabilityDiscovery;
  common: CommonCapabilityEngine;
  native: NativeCapabilityEngine;
  /** The SAME TaskManager the engines use, so an active step can be cancelled by id. */
  taskManager: TaskManager;
  host: string;
  primaryAgent: string;
}

/**
 * Executes bounded, multi-step workflows composed from common/native capabilities.
 * Provider-aware but never provider-hardcoded: each step's capability is resolved against
 * the selected provider via capability discovery. Steps run through the existing engines
 * (and thus the shared TaskManager, retry/access/redaction/normalization). No recursion.
 */
export class WorkflowEngine {
  constructor(private readonly deps: WorkflowEngineDeps) {}

  async run(request: WorkflowRequest, signal?: AbortSignal): Promise<WorkflowResult> {
    const def = this.deps.workflows.require(request.workflowId);
    this.deps.providers.require(request.providerId); // PROVIDER_NOT_FOUND / _DISABLED

    const discovered = await this.deps.discovery.discoverProvider(request.providerId);
    if (!discovered.available) {
      throw new OrchestratorError(
        'PROVIDER_UNAVAILABLE',
        `Provider '${request.providerId}' is unavailable`,
      );
    }
    const availableCommon = new Set<string>(discovered.common);
    const availableNative = new Set<string>(discovered.native.map((n) => n.id));

    const execution = buildExecutionIdentity({
      host: this.deps.host,
      primaryAgent: this.deps.primaryAgent,
      provider: request.providerId,
    });
    const authorizedAccess: AccessMode =
      request.accessMode ?? def.defaultAccessMode ?? 'read-only';
    const executionMode = request.executionMode ?? 'foreground';

    const ctx: WorkflowContext = {
      workflowId: def.id,
      providerId: request.providerId,
      objective: request.objective,
      authorizedAccess,
      executionMode,
      data: {},
      stepResults: [],
    };

    const start = Date.now();
    const deadline = start + resolveTimeout({ executionMode, taskTimeoutMs: request.timeoutMs });
    let status: WorkflowStatus = 'completed';

    for (const step of def.steps) {
      if (signal?.aborted) {
        status = 'cancelled';
        break;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        ctx.stepResults.push(this.skipped(step, 'timeout-budget-exhausted'));
        status = 'timed_out';
        break;
      }

      // Resolve the effective capability from what the provider actually offers (by id,
      // never by provider name). A resolver returning undefined ⇒ no supported capability.
      let effectiveType = step.capabilityType;
      let effectiveId = step.capabilityId;
      if (step.resolveCapability) {
        const resolved = step.resolveCapability({
          common: [...availableCommon],
          native: [...availableNative],
        });
        if (!resolved) {
          if (step.optional) {
            ctx.stepResults.push(this.skipped(step, 'capability-unavailable'));
            continue;
          }
          ctx.stepResults.push(this.failedUnsupported(step));
          status = 'failed';
          break;
        }
        effectiveType = resolved.capabilityType;
        effectiveId = resolved.capabilityId;
      }

      const available =
        effectiveType === 'common'
          ? availableCommon.has(effectiveId)
          : availableNative.has(effectiveId);
      if (!available) {
        if (step.optional) {
          ctx.stepResults.push(this.skipped(step, 'capability-unavailable'));
          continue;
        }
        ctx.stepResults.push(this.failedUnsupported(step));
        status = 'failed';
        break;
      }

      const stepAccess: AccessMode = step.accessMode ?? 'read-only';
      if (isWriteAccess(stepAccess) && !isWriteAccess(authorizedAccess)) {
        if (step.optional) {
          ctx.stepResults.push(this.skipped(step, 'write-not-authorized'));
          continue;
        }
        ctx.stepResults.push({
          stepId: step.id,
          capabilityType: effectiveType,
          capabilityId: effectiveId,
          status: 'failed',
          error: new OrchestratorError(
            'INVALID_TASK',
            `Step '${step.id}' requires write access that was not authorized`,
          ).toJSON(),
        });
        status = 'failed';
        break;
      }

      const stepTaskId = randomUUID();
      const runPromise = this.execute(step, ctx, effectiveType, effectiveId, stepAccess, remaining, request, stepTaskId);
      runPromise.catch(() => undefined); // abandoned step must not raise unhandled rejection

      const outcome = await raceAbort(runPromise, signal);

      if (outcome.kind === 'aborted') {
        // Delegate to TaskManager — no second cancellation system. Truthful outcome;
        // never claims process termination unless the provider confirms it.
        const cancel = await this.deps.taskManager
          .cancel(stepTaskId)
          .catch(() => ({ outcome: 'waiting-stopped' as const }));
        ctx.stepResults.push({
          stepId: step.id,
          capabilityType: effectiveType,
          capabilityId: effectiveId,
          status: 'cancelled',
          summary: `cancellation: ${cancel.outcome}`,
        });
        status = 'cancelled';
        break; // no subsequent step starts
      }

      if (outcome.kind === 'error') {
        const error =
          outcome.error instanceof OrchestratorError
            ? outcome.error
            : new OrchestratorError('TASK_FAILED', 'Step failed');
        const timedOut = error.code === 'TASK_TIMED_OUT';
        ctx.stepResults.push({
          stepId: step.id,
          capabilityType: effectiveType,
          capabilityId: effectiveId,
          status: timedOut ? 'timed_out' : 'failed',
          error: error.toJSON(),
        });
        if (timedOut) {
          // A per-step timeout is a hard budget stop for the whole workflow.
          status = 'timed_out';
          break;
        }
        if (!step.optional) {
          status = 'failed';
          break;
        }
        continue;
      }

      step.interpret?.(outcome.result, ctx);
      ctx.stepResults.push({
        stepId: step.id,
        capabilityType: effectiveType,
        capabilityId: effectiveId,
        status: 'completed',
        ...(outcome.result.summary !== undefined ? { summary: outcome.result.summary } : {}),
      });
    }

    return {
      workflowId: def.id,
      provider: request.providerId,
      status,
      steps: ctx.stepResults,
      summary: this.summarize(def.id, status, ctx.stepResults),
      ...(Object.keys(ctx.data).length > 0 ? { outputs: ctx.data } : {}),
      metadata: { execution, durationMs: Date.now() - start, advisory: true },
    };
  }

  private execute(
    step: WorkflowStep,
    ctx: WorkflowContext,
    capabilityType: CapabilityType,
    capabilityId: string,
    accessMode: AccessMode,
    remainingMs: number,
    request: WorkflowRequest,
    taskId: string,
  ): Promise<OrchestratorResult> {
    const input = step.prepare(ctx);
    if (capabilityType === 'common') {
      return this.deps.common.run({
        taskId,
        type: capabilityId as CommonCapabilityId,
        providerId: ctx.providerId,
        objective: input.objective ?? ctx.objective,
        accessMode,
        executionMode: 'foreground',
        timeoutMs: remainingMs,
      });
    }
    return this.deps.native.run({
      taskId,
      providerId: ctx.providerId,
      capabilityId,
      input: input.input,
      allowWrite: isWriteAccess(accessMode),
      executionMode: 'foreground',
      timeoutMs: remainingMs,
      ...(input.nativeContext !== undefined ? { nativeContext: input.nativeContext } : {}),
      ...(request.allowUnredacted !== undefined ? { allowUnredacted: request.allowUnredacted } : {}),
      ...(request.execContext ? { execContext: request.execContext } : {}),
    });
  }

  private skipped(step: WorkflowStep, reason: SkipReason): StepResult {
    return {
      stepId: step.id,
      capabilityType: step.capabilityType,
      capabilityId: step.capabilityId,
      status: 'skipped',
      skipReason: reason,
    };
  }

  private failedUnsupported(step: WorkflowStep): StepResult {
    const code =
      step.capabilityType === 'common'
        ? 'PROVIDER_CAPABILITY_UNSUPPORTED'
        : 'PROVIDER_NATIVE_CAPABILITY_UNSUPPORTED';
    return {
      stepId: step.id,
      capabilityType: step.capabilityType,
      capabilityId: step.capabilityId,
      status: 'failed',
      error: new OrchestratorError(
        code,
        `Provider '${step.capabilityId}' capability unavailable for step '${step.id}'`,
      ).toJSON(),
    };
  }

  private summarize(id: string, status: WorkflowStatus, steps: StepResult[]): string {
    const done = steps.filter((s) => s.status === 'completed').length;
    return `Workflow '${id}' ${status}: ${done}/${steps.length} steps completed.`;
  }
}

type StepOutcome =
  | { kind: 'result'; result: OrchestratorResult }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' };

/** Resolves with the step result/error, or 'aborted' if the signal fires first. */
function raceAbort(runPromise: Promise<OrchestratorResult>, signal?: AbortSignal): Promise<StepOutcome> {
  const runOutcome: Promise<StepOutcome> = runPromise.then(
    (result) => ({ kind: 'result', result }),
    (error) => ({ kind: 'error', error }),
  );
  if (!signal) return runOutcome;
  if (signal.aborted) return Promise.resolve({ kind: 'aborted' });
  const aborted = new Promise<StepOutcome>((resolve) => {
    signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
  });
  return Promise.race([runOutcome, aborted]);
}
