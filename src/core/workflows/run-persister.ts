import type { OrchestratorResult } from '../results/result.js';
import {
  type PersistedWorkflowRun,
  type PersistedWorkflowStep,
  type RunStatus,
} from '../persistence/records.js';
import { toPersistedError, isoAt } from '../persistence/serialization.js';
import type { WorkflowRunStore } from '../persistence/workflow-run-store.js';
import type { WorkflowContext, WorkflowStatus } from './workflow.js';
import type { ResumeReasonCode } from './resume/resume-types.js';

export interface RunPersisterSeed {
  workflowRunId: string;
  workflowId: string;
  providerId: string;
  accessMode: string;
  input: unknown;
  attempt: number;
  retryOfWorkflowRunId?: string;
  workflowDefinitionVersion?: number;
  workflowDefinitionFingerprint?: string;
}

export interface RunPersisterResumeSeed {
  run: PersistedWorkflowRun;
  resumeFromStepId: string;
  reasonCode: ResumeReasonCode;
  ownerId: string;
  now?: () => number;
}

/**
 * Incrementally persists a workflow run's durable state. A no-op when no store is configured,
 * so the engine behaves identically without persistence. The run is created `running`; each
 * step is flushed as `running` BEFORE its external execution begins, and every already-settled
 * step is folded to its final status at each boundary (so a real crash mid-step preserves the
 * completed steps and leaves only the in-flight step `running`). Provider session metadata is
 * stored OPAQUELY. Redaction-at-rest is applied by the durable store on write.
 */
export class RunPersister {
  private run: PersistedWorkflowRun | undefined;
  private resumed = false;
  private evidenceArchived = false;

  /** Enter resume mode over an EXISTING run: reuse id, preserve createdAt, bump resume bookkeeping. */
  static forResume(store: WorkflowRunStore, seed: RunPersisterResumeSeed): RunPersister {
    const p = new RunPersister(store, {
      workflowRunId: seed.run.workflowRunId,
      workflowId: seed.run.workflowId,
      providerId: seed.run.providerId ?? '',
      accessMode: seed.run.accessMode ?? 'read-only',
      input: seed.run.input,
      attempt: seed.run.attempt,
    }, { skipCreate: true });
    const at = isoAt((seed.now ?? Date.now)());
    const resumeAttempt = (seed.run.resumeAttempt ?? 0) + 1;
    p.run = {
      ...seed.run,
      status: 'running',
      resumeAttempt,
      lastResumedAt: at,
      updatedAt: at,
      resumeHistory: [
        ...(seed.run.resumeHistory ?? []),
        { resumeAttempt, resumeFromStepId: seed.resumeFromStepId, reasonCode: seed.reasonCode, ownerId: seed.ownerId, resumedAt: at },
      ],
    };
    p.resumed = true;
    store.updateRun(p.run);
    return p;
  }

  constructor(
    private readonly store: WorkflowRunStore | undefined,
    seed: RunPersisterSeed,
    opts: { skipCreate?: boolean } = {},
  ) {
    if (!store) return;
    const at = isoAt();
    this.run = {
      workflowRunId: seed.workflowRunId,
      workflowId: seed.workflowId,
      providerId: seed.providerId,
      status: 'running',
      accessMode: seed.accessMode,
      input: seed.input,
      steps: [],
      attempt: seed.attempt,
      createdAt: at,
      startedAt: at,
      updatedAt: at,
      ...(seed.retryOfWorkflowRunId !== undefined
        ? { retryOfWorkflowRunId: seed.retryOfWorkflowRunId }
        : {}),
      ...(seed.workflowDefinitionVersion !== undefined
        ? { workflowDefinitionVersion: seed.workflowDefinitionVersion }
        : {}),
      ...(seed.workflowDefinitionFingerprint !== undefined
        ? { workflowDefinitionFingerprint: seed.workflowDefinitionFingerprint }
        : {}),
    };
    if (!opts.skipCreate) store.createRun(this.run);
  }

  /**
   * Folds settled steps to their final status, then marks `stepId` as the running current
   * step, flushing before execution begins. So on a crash: prior steps stay settled, the
   * current step is `running`.
   */
  beginStep(
    ctx: WorkflowContext,
    stepId: string,
    capabilityType: 'common' | 'native',
    capabilityId: string,
    write: boolean,
  ): void {
    if (!this.run) return;
    this.foldSettled(ctx);
    // Capture the cumulative data produced by all steps completed BEFORE this one, so a crash
    // mid-step leaves run.output holding the preserved steps' interpreted data (used as
    // seededData on resume). finalize() still captures the terminal output.
    if (Object.keys(ctx.data).length > 0) this.run.output = ctx.data;
    this.run.currentStepId = stepId;
    const step = this.stepFor(stepId);
    step.status = 'running';
    step.capabilityType = capabilityType;
    step.capabilityId = capabilityId;
    step.write = write;
    step.startedAt = isoAt();
    this.flush();
  }

  /** Captures opaque provider session metadata (never interpreted here). */
  captureSession(result: OrchestratorResult | undefined): void {
    if (!this.run || !result?.metadata?.providerStatus) return;
    this.run.providerSessionMetadata = result.metadata.providerStatus;
    this.flush();
  }

  captureEvidence(evidence: unknown): void {
    if (!this.run) return;
    if (this.resumed && this.run.verificationEvidence !== undefined && !this.evidenceArchived) {
      this.run.verificationAttempts = [...(this.run.verificationAttempts ?? []), this.run.verificationEvidence];
      this.run.activeVerificationAttempt = this.run.verificationAttempts.length;
      this.evidenceArchived = true;
    }
    this.run.verificationEvidence = evidence;
    this.flush();
  }

  /** Writes the terminal status after folding all settled step results and outputs. */
  finalize(status: WorkflowStatus, ctx: WorkflowContext): void {
    if (!this.run || !this.store) return;
    this.foldSettled(ctx);
    if (Object.keys(ctx.data).length > 0) this.run.output = ctx.data;
    if (ctx.data.verificationEvidence !== undefined) {
      this.run.verificationEvidence = ctx.data.verificationEvidence;
    }
    this.run.status = status as RunStatus;
    delete this.run.currentStepId;
    this.run.completedAt = isoAt();
    this.flush();
  }

  private foldSettled(ctx: WorkflowContext): void {
    if (!this.run) return;
    for (const sr of ctx.stepResults) {
      const step = this.stepFor(sr.stepId);
      step.status = sr.status;
      step.capabilityType = sr.capabilityType;
      step.capabilityId = sr.capabilityId;
      if (sr.summary !== undefined) step.summary = sr.summary;
      if (sr.skipReason !== undefined) step.skipReason = sr.skipReason;
      if (sr.error !== undefined) step.error = toPersistedError(sr.error);
      if (step.completedAt === undefined) step.completedAt = isoAt();
    }
  }

  private stepFor(stepId: string): PersistedWorkflowStep {
    const existing = this.run!.steps.find((s) => s.stepId === stepId);
    if (existing) return existing;
    const created: PersistedWorkflowStep = { stepId, status: 'running', attempt: this.run!.attempt };
    this.run!.steps.push(created);
    return created;
  }

  private flush(): void {
    if (!this.store || !this.run) return;
    this.run.updatedAt = isoAt();
    this.store.updateRun(this.run);
  }
}
