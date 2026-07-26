import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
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
import type { OrchestratorConfig } from '../config/config-schema.js';
import {
  resolveVerificationCommands,
  type DetectionResult,
} from '../verification/command-resolver.js';
import { classifyVerification, type VerificationEvidence } from '../verification/evidence.js';
import type { VerificationEngine } from '../verification/verification-engine.js';
import type { WorkflowRunStore } from '../persistence/workflow-run-store.js';
import type { PersistedWorkflowStep } from '../persistence/records.js';
import type { LeaseManager } from '../persistence/lease.js';
import { RunPersister } from './run-persister.js';
import { computeWorkflowFingerprint } from './resume/workflow-fingerprint.js';
import { assessResume } from './resume/resume-assessment.js';
import { buildResumePlan } from './resume/resume-planner.js';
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
  /** Optional deterministic verification (for verification steps). */
  verification?: VerificationEngine;
  /** Optional durable run store; when present, run state survives host restarts. */
  runStore?: WorkflowRunStore;
  /** Optional lease manager (single-host double-resume guard); required for resume(). */
  leaseManager?: LeaseManager;
  /** Owner id for leases acquired by this engine instance. */
  leaseOwnerId?: string;
  workspaceRoot?: string;
  config?: OrchestratorConfig;
  detect?: () => DetectionResult;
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

    const workflowRunId = request.workflowRunId ?? randomUUID();
    const attempt = request.attempt ?? 1;
    const ctx: WorkflowContext = {
      workflowId: def.id,
      workflowRunId,
      providerId: request.providerId,
      objective: request.objective,
      authorizedAccess,
      executionMode,
      data: {},
      stepResults: [],
    };

    const persister = request.resumeFrom
      ? RunPersister.forResume(this.deps.runStore!, {
          run: this.deps.runStore!.getRun(workflowRunId)!,
          resumeFromStepId: request.resumeFrom.fromStepId,
          reasonCode: request.resumeFrom.reasonCode,
          ownerId: request.resumeFrom.ownerId,
        })
      : new RunPersister(this.deps.runStore, {
          workflowRunId,
          workflowId: def.id,
          providerId: request.providerId,
          accessMode: authorizedAccess,
          input: this.persistedInput(request),
          attempt,
          ...(request.retryOfWorkflowRunId !== undefined
            ? { retryOfWorkflowRunId: request.retryOfWorkflowRunId }
            : {}),
          workflowDefinitionVersion: def.version ?? 1,
          workflowDefinitionFingerprint: computeWorkflowFingerprint(def),
        });

    if (request.resumeFrom) {
      Object.assign(ctx.data, request.resumeFrom.seededData);
      for (const s of request.resumeFrom.preserved) {
        ctx.stepResults.push({
          stepId: s.stepId,
          capabilityType: s.capabilityType ?? 'common',
          capabilityId: s.capabilityId ?? '',
          status: s.status === 'skipped' ? 'skipped' : 'completed',
          ...(s.summary !== undefined ? { summary: s.summary } : {}),
          ...(s.skipReason !== undefined ? { skipReason: s.skipReason as SkipReason } : {}),
        });
      }
    }

    const start = Date.now();
    const deadline = start + resolveTimeout({ executionMode, taskTimeoutMs: request.timeoutMs });
    let status: WorkflowStatus = 'completed';

    for (const step of def.steps) {
      if (request.resumeFrom?.preserved.some((p) => p.stepId === step.id)) {
        continue;
      }
      // Heartbeat: renew the lease at each step boundary during a resume.
      if (request.resumeFrom) {
        this.deps.leaseManager?.renew(workflowRunId, request.resumeFrom.ownerId);
      }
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

      if (step.kind === 'verification') {
        persister.beginStep(ctx, step.id, step.capabilityType, step.capabilityId, false);
        const stepTaskId = randomUUID();
        const runPromise = this.runVerification(ctx, request, remaining, stepTaskId);
        runPromise.catch(() => undefined);
        const raced = await Promise.race([
          runPromise.then((evidence) => ({ aborted: false as const, evidence })),
          abortSignalPromise(signal),
        ]);

        if (raced.aborted) {
          await this.deps.taskManager.cancel(stepTaskId).catch(() => undefined);
          ctx.data.verification = 'not-verified';
          ctx.stepResults.push({
            stepId: step.id,
            capabilityType: step.capabilityType,
            capabilityId: step.capabilityId,
            status: 'cancelled',
            summary: 'verification cancelled',
          });
          status = 'cancelled';
          break;
        }

        const evidence = raced.evidence;
        ctx.data.verificationEvidence = evidence;
        persister.captureEvidence(evidence);
        const level = classifyVerification(evidence);
        ctx.data.verification = level;
        const required = request.verification?.required === true;
        if (evidence.overallOutcome === 'cancelled') {
          ctx.stepResults.push({
            stepId: step.id,
            capabilityType: step.capabilityType,
            capabilityId: step.capabilityId,
            status: 'cancelled',
            summary: 'verification cancelled',
          });
          status = 'cancelled';
          break;
        }
        if (required && level !== 'verified') {
          ctx.stepResults.push({
            stepId: step.id,
            capabilityType: step.capabilityType,
            capabilityId: step.capabilityId,
            status: 'failed',
            error: new OrchestratorError(
              'TASK_FAILED',
              `Required verification not satisfied (${level}${evidence.reason ? `: ${evidence.reason}` : ''})`,
            ).toJSON(),
          });
          status = 'failed';
          break;
        }
        ctx.stepResults.push({
          stepId: step.id,
          capabilityType: step.capabilityType,
          capabilityId: step.capabilityId,
          status: 'completed',
          summary: `verification: ${level} (${evidence.overallOutcome})`,
        });
        continue;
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

      persister.beginStep(ctx, step.id, effectiveType, effectiveId, isWriteAccess(stepAccess));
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
      persister.captureSession(outcome.result);
      ctx.stepResults.push({
        stepId: step.id,
        capabilityType: effectiveType,
        capabilityId: effectiveId,
        status: 'completed',
        ...(outcome.result.summary !== undefined ? { summary: outcome.result.summary } : {}),
      });
    }

    persister.finalize(status, ctx);

    return {
      workflowId: def.id,
      workflowRunId,
      provider: request.providerId,
      status,
      steps: ctx.stepResults,
      summary: this.summarize(def.id, status, ctx.stepResults),
      ...(Object.keys(ctx.data).length > 0 ? { outputs: ctx.data } : {}),
      metadata: { execution, durationMs: Date.now() - start, advisory: true },
    };
  }

  /**
   * Explicitly resume an interrupted run — continues the SAME run from the next safe step.
   * Never called at startup. Re-validates the assessment immediately, acquires an execution
   * lease (double-resume guard), enforces fresh write authorization, then executes from the
   * resume point reusing preserved completed-step outputs. Retry (new run) is unaffected.
   */
  async resume(
    workflowRunId: string,
    opts: { accessMode?: AccessMode; timeoutMs?: number } = {},
  ): Promise<WorkflowResult> {
    if (!this.deps.runStore || !this.deps.leaseManager) {
      throw new OrchestratorError(
        'INVALID_CONFIGURATION',
        'Resume requires a durable run store and lease manager',
      );
    }
    const runStore = this.deps.runStore;
    const leaseManager = this.deps.leaseManager;
    const ownerId = this.deps.leaseOwnerId ?? 'engine';

    const existing = runStore.getRun(workflowRunId);
    if (!existing) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${workflowRunId}'`);
    // A run in 'resuming' is already leased/executing (another owner) — the double-resume guard.
    if (existing.status === 'resuming') {
      throw new OrchestratorError('WORKFLOW_ALREADY_ACTIVE', `Run '${workflowRunId}' is already being resumed`);
    }
    if (existing.status !== 'interrupted') {
      throw new OrchestratorError(
        'WORKFLOW_NOT_INTERRUPTED',
        `Run '${workflowRunId}' is not interrupted (status '${existing.status}')`,
      );
    }
    const def = this.deps.workflows.require(existing.workflowId);

    // Re-validate immediately (guards against stale plans).
    const assessment = assessResume(existing, def);
    if (assessment.status === 'requires-review') {
      throw new OrchestratorError(
        'WORKFLOW_REQUIRES_REVIEW',
        `Run '${workflowRunId}' requires review (${assessment.reasonCode})`,
        assessment,
      );
    }
    if (assessment.status !== 'resumable') {
      const code = assessment.reasonCode === 'WORKFLOW_DEFINITION_CHANGED'
        ? 'WORKFLOW_DEFINITION_CHANGED'
        : 'WORKFLOW_NOT_RESUMABLE';
      throw new OrchestratorError(
        code,
        `Run '${workflowRunId}' is not resumable (${assessment.reasonCode})`,
        assessment,
      );
    }
    const plan = buildResumePlan(existing, def, assessment);

    // Fresh authorization: a remaining write step requires explicit workspace-write now.
    const authorizedAccess: AccessMode = opts.accessMode ?? 'read-only';
    if (assessment.requiresWriteAuthorization && !isWriteAccess(authorizedAccess)) {
      throw new OrchestratorError(
        'RESUME_AUTHORIZATION_REQUIRED',
        `Resuming run '${workflowRunId}' needs explicit --access workspace-write`,
        assessment,
      );
    }

    // Atomically acquire the lease (interrupted -> resuming). Fails if another owner holds it.
    const leased = leaseManager.acquire(workflowRunId, ownerId);
    if (!leased) {
      throw new OrchestratorError('WORKFLOW_ALREADY_ACTIVE', `Run '${workflowRunId}' is already being resumed`);
    }

    try {
      const preserved = existing.steps.filter((s) => plan.preservedStepIds.includes(s.stepId));
      const seededData = (existing.output as Record<string, unknown> | undefined) ?? {};
      const input = existing.input as { objective: string; verification?: unknown };
      const request: WorkflowRequest = {
        workflowId: existing.workflowId,
        providerId: existing.providerId!,
        objective: input.objective,
        accessMode: authorizedAccess,
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        ...(input.verification !== undefined
          ? { verification: input.verification as NonNullable<WorkflowRequest['verification']> }
          : {}),
        workflowRunId,
        attempt: existing.attempt,
        resumeFrom: {
          fromStepId: plan.resumeFromStepId,
          reasonCode: plan.reasonCode,
          preserved,
          seededData,
          ownerId,
        },
      };
      return await this.run(request);
    } finally {
      // Terminal state persisted by run(); clear the lease (crash would leave it to expire).
      leaseManager.release(workflowRunId, ownerId);
    }
  }

  /** Minimal, reusable-on-retry validated input persisted with the run. */
  private persistedInput(request: WorkflowRequest): unknown {
    return {
      objective: request.objective,
      ...(request.accessMode !== undefined ? { accessMode: request.accessMode } : {}),
      ...(request.executionMode !== undefined ? { executionMode: request.executionMode } : {}),
      ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
      ...(request.verification !== undefined ? { verification: request.verification } : {}),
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
    const input = step.prepare?.(ctx) ?? {};
    if (capabilityType === 'common') {
      return this.deps.common.run({
        taskId,
        type: capabilityId as CommonCapabilityId,
        providerId: ctx.providerId,
        objective: input.objective ?? ctx.objective,
        accessMode,
        executionMode: 'foreground',
        timeoutMs: remainingMs,
        workflowRunId: ctx.workflowRunId,
      });
    }
    // Supply native runtime facts derived from the workspace (e.g. git repo present),
    // merged under any caller-provided execContext.
    const execContext = { ...this.baseExecContext(), ...(request.execContext ?? {}) };
    return this.deps.native.run({
      taskId,
      providerId: ctx.providerId,
      capabilityId,
      input: input.input,
      allowWrite: isWriteAccess(accessMode),
      executionMode: 'foreground',
      timeoutMs: remainingMs,
      workflowRunId: ctx.workflowRunId,
      ...(input.nativeContext !== undefined ? { nativeContext: input.nativeContext } : {}),
      ...(request.allowUnredacted !== undefined ? { allowUnredacted: request.allowUnredacted } : {}),
      execContext,
    });
  }

  private baseExecContext(): { hasWorkspace?: boolean; hasGitRepository?: boolean } {
    if (this.deps.workspaceRoot === undefined) return {};
    return {
      hasWorkspace: true,
      hasGitRepository: existsSync(path.join(this.deps.workspaceRoot, '.git')),
    };
  }

  private runVerification(
    ctx: WorkflowContext,
    request: WorkflowRequest,
    remainingMs: number,
    stepTaskId: string,
  ): Promise<VerificationEvidence> {
    if (!this.deps.verification || this.deps.workspaceRoot === undefined) {
      return Promise.resolve({
        attempted: false,
        commandSource: 'none',
        commands: [],
        overallOutcome: 'not_run',
        reason: 'verification-engine-unavailable',
      });
    }
    const resolved = resolveVerificationCommands({
      ...(request.verification?.commands ? { explicit: request.verification.commands } : {}),
      ...(this.deps.config?.rescueVerification?.commands
        ? { configCommands: this.deps.config.rescueVerification.commands }
        : {}),
      ...(this.deps.detect ? { detect: this.deps.detect } : {}),
    });
    return this.deps.verification.run({
      providerId: ctx.providerId,
      commands: resolved.commands,
      source: resolved.source,
      timeoutMs: remainingMs,
      taskId: stepTaskId,
      ...(request.verification?.continueAfterFailure !== undefined
        ? { continueAfterFailure: request.verification.continueAfterFailure }
        : {}),
      ...(request.verification?.perCommandTimeoutMs !== undefined
        ? { perCommandTimeoutMs: request.verification.perCommandTimeoutMs }
        : {}),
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

/** Resolves only when the signal aborts (never resolves without a signal). */
function abortSignalPromise(signal?: AbortSignal): Promise<{ aborted: true }> {
  if (!signal) return new Promise<{ aborted: true }>(() => undefined);
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise((resolve) =>
    signal.addEventListener('abort', () => resolve({ aborted: true }), { once: true }),
  );
}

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
