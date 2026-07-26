import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { TaskStatus } from '../capabilities/types.js';
import { OrchestratorError, type OrchestratorErrorJSON } from '../errors/orchestrator-error.js';
import type { CancelResult } from '../providers/provider.js';
import type { OrchestratorResult } from '../results/result.js';
import { InMemoryTaskStore, type TaskStore } from './task-store.js';
import {
  isValidTransition,
  TERMINAL_STATUSES,
  type AnyTask,
  type TaskRecord,
} from './task-status.js';

/** A unit of work handed to the TaskManager (built by an engine). */
export interface TaskJob {
  task: AnyTask;
  timeoutMs: number;
  execute: (signal: AbortSignal) => Promise<OrchestratorResult>;
  cancel?: () => Promise<CancelResult>;
}

export interface TaskSchedulerConfig {
  maxConcurrent?: number;
  providerLimits?: Record<string, number>;
}

export interface TaskManagerOptions {
  store?: TaskStore;
  config?: TaskSchedulerConfig;
  logger?: Logger;
}

export interface StatusView {
  taskId: string;
  kind: 'common' | 'native';
  capabilityType: 'common' | 'native';
  capabilityId: string;
  provider: string;
  executionMode: string;
  accessMode?: string;
  status: TaskStatus;
  queuedAt?: number;
  startedAt?: number;
  completedAt?: number;
  timeoutMs: number;
  cancellation?: string;
}

export type ResultOutcome =
  | { state: 'completed'; result: OrchestratorResult }
  | { state: 'failed' | 'timed_out' | 'cancelled'; error: OrchestratorErrorJSON }
  | { state: 'pending'; status: TaskStatus };

interface Runtime {
  job: TaskJob;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
}

const DEFAULT_MAX_CONCURRENT = 4;

/**
 * In-memory, session-scoped task manager (FR-035): deterministic lifecycle, a bounded
 * FIFO concurrency pool (FR-037), per-task timeouts (FR-036), and honest cancellation
 * (FR-025). Concurrency/timeout state lives here; engines hand it an execute closure.
 */
export class TaskManager {
  private readonly store: TaskStore;
  private readonly logger?: Logger;
  private readonly maxConcurrent: number;
  private readonly providerLimits: Record<string, number>;

  private readonly queue: string[] = [];
  private readonly runtimes = new Map<string, Runtime>();
  private readonly waiters = new Map<string, (rec: TaskRecord) => void>();
  private runningGlobal = 0;
  private readonly runningByProvider = new Map<string, number>();

  constructor(options: TaskManagerOptions = {}) {
    this.store = options.store ?? new InMemoryTaskStore();
    if (options.logger) this.logger = options.logger;
    this.maxConcurrent = options.config?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
    this.providerLimits = options.config?.providerLimits ?? {};
  }

  // ---- low-level record primitives ----------------------------------------

  create(spec: Omit<AnyTask, 'id'>): TaskRecord {
    const id = randomUUID();
    const task = { ...spec, id } as AnyTask;
    const record: TaskRecord = { task, status: 'created', createdAt: Date.now() };
    this.store.set(record);
    return record;
  }

  get(id: string): TaskRecord | undefined {
    return this.store.get(id);
  }

  require(id: string): TaskRecord {
    const record = this.store.get(id);
    if (!record) throw new OrchestratorError('TASK_NOT_FOUND', `Unknown task '${id}'`);
    return record;
  }

  list(): TaskRecord[] {
    return this.store.list();
  }

  transition(id: string, status: TaskStatus): TaskRecord {
    const record = this.require(id);
    if (!isValidTransition(record.status, status)) {
      throw new OrchestratorError(
        'INVALID_TASK',
        `Invalid task transition '${record.status}' → '${status}'`,
      );
    }
    record.status = status;
    if (status === 'queued') record.queuedAt = Date.now();
    if (status === 'running' && record.startedAt === undefined) record.startedAt = Date.now();
    if (TERMINAL_STATUSES.has(status)) record.endedAt = Date.now();
    // Durable write-through: persist the record (with any result/error/cancellation set just
    // before this transition) so lifecycle state survives a host restart. For the in-memory
    // store this re-sets the same reference (a no-op); for a durable store it writes to disk.
    this.store.set(record);
    this.log('task.transition', { taskId: id, status });
    return record;
  }

  // ---- submission & scheduling --------------------------------------------

  submit(job: TaskJob): TaskRecord {
    const record: TaskRecord = { task: job.task, status: 'created', createdAt: Date.now() };
    this.store.set(record);
    this.runtimes.set(job.task.id, { job, controller: new AbortController(), settled: false });
    this.transition(job.task.id, 'validated');
    this.transition(job.task.id, 'queued');
    this.queue.push(job.task.id);
    this.log('task.queued', { taskId: job.task.id, provider: job.task.providerId });
    this.pump();
    return this.require(job.task.id);
  }

  waitFor(id: string): Promise<TaskRecord> {
    const record = this.require(id);
    if (TERMINAL_STATUSES.has(record.status)) return Promise.resolve(record);
    return new Promise((resolve) => this.waiters.set(id, resolve));
  }

  private providerLimit(providerId: string): number {
    const declared = this.providerLimits[providerId] ?? Number.POSITIVE_INFINITY;
    return Math.min(declared, this.maxConcurrent);
  }

  /** Starts as many queued tasks as capacity allows, in FIFO order. */
  private pump(): void {
    if (this.runningGlobal >= this.maxConcurrent) return;
    const toStart: string[] = [];
    for (const id of this.queue) {
      if (this.runningGlobal + toStart.length >= this.maxConcurrent) break;
      const record = this.store.get(id);
      if (!record) continue;
      const providerId = record.task.providerId;
      const providerRunning =
        (this.runningByProvider.get(providerId) ?? 0) +
        toStart.filter((t) => this.store.get(t)?.task.providerId === providerId).length;
      if (providerRunning >= this.providerLimit(providerId)) continue; // provider full; try next (FIFO scan)
      toStart.push(id);
    }
    for (const id of toStart) {
      const idx = this.queue.indexOf(id);
      if (idx >= 0) this.queue.splice(idx, 1);
      this.start(id);
    }
  }

  private start(id: string): void {
    const runtime = this.runtimes.get(id);
    if (!runtime) return;
    const record = this.transition(id, 'running');
    const providerId = record.task.providerId;
    this.runningGlobal += 1;
    this.runningByProvider.set(providerId, (this.runningByProvider.get(providerId) ?? 0) + 1);
    this.log('task.started', { taskId: id, provider: providerId });

    runtime.timer = setTimeout(() => this.finalize(id, () => this.onTimeout(id)), runtime.job.timeoutMs);

    runtime.job
      .execute(runtime.controller.signal)
      .then((result) => this.finalize(id, () => this.onComplete(id, result)))
      .catch((err: unknown) => this.finalize(id, () => this.onFail(id, err)));
  }

  /** Runs the first settling event for a task exactly once, releasing its slot. */
  private finalize(id: string, apply: () => void): void {
    const runtime = this.runtimes.get(id);
    if (!runtime || runtime.settled) return;
    runtime.settled = true;
    if (runtime.timer) clearTimeout(runtime.timer);
    this.release(id);
    apply();
  }

  private release(id: string): void {
    const record = this.store.get(id);
    if (!record) return;
    const providerId = record.task.providerId;
    this.runningGlobal = Math.max(0, this.runningGlobal - 1);
    this.runningByProvider.set(
      providerId,
      Math.max(0, (this.runningByProvider.get(providerId) ?? 1) - 1),
    );
    this.pump();
  }

  private onComplete(id: string, result: OrchestratorResult): void {
    const record = this.require(id);
    if (record.status !== 'running') return; // late; do not overwrite terminal state
    record.result = result;
    this.transition(id, 'completed');
    this.log('task.completed', { taskId: id });
    this.resolveWaiter(id);
  }

  private onFail(id: string, err: unknown): void {
    const record = this.require(id);
    if (record.status !== 'running') return;
    record.error =
      err instanceof OrchestratorError
        ? err
        : new OrchestratorError('TASK_FAILED', err instanceof Error ? err.message : 'Task failed');
    this.transition(id, 'failed');
    this.log('task.failed', { taskId: id, error: record.error.code });
    this.resolveWaiter(id);
  }

  private onTimeout(id: string): void {
    const record = this.require(id);
    if (record.status !== 'running') return;
    this.runtimes.get(id)?.controller.abort(); // stop waiting / signal; no termination claim
    record.error = new OrchestratorError('TASK_TIMED_OUT', `Task '${id}' timed out`);
    this.transition(id, 'timed_out');
    this.log('task.timed_out', { taskId: id });
    this.resolveWaiter(id);
  }

  private resolveWaiter(id: string): void {
    const waiter = this.waiters.get(id);
    if (waiter) {
      waiter(this.require(id));
      this.waiters.delete(id);
    }
  }

  // ---- cancellation --------------------------------------------------------

  async cancel(id: string): Promise<CancelResult> {
    const record = this.require(id);

    if (TERMINAL_STATUSES.has(record.status)) {
      return { outcome: 'waiting-stopped' };
    }

    if (record.status === 'queued') {
      const idx = this.queue.indexOf(id);
      if (idx >= 0) this.queue.splice(idx, 1);
      record.cancellation = 'accepted';
      this.transition(id, 'cancelled');
      this.markSettled(id);
      this.log('task.cancelled', { taskId: id, stage: 'queued' });
      this.resolveWaiter(id);
      return { outcome: 'accepted' };
    }

    // running
    const runtime = this.runtimes.get(id);
    if (!runtime?.job.cancel) {
      return { outcome: 'unsupported' };
    }
    const outcome = await runtime.job.cancel();
    if (outcome.outcome === 'accepted' || outcome.outcome === 'process-terminated') {
      this.finalize(id, () => {
        const rec = this.require(id);
        if (rec.status !== 'running') return;
        rec.cancellation = outcome.outcome;
        rec.error = new OrchestratorError('TASK_CANCELLED', `Task '${id}' cancelled`);
        this.transition(id, 'cancelled');
        this.log('task.cancelled', { taskId: id, stage: 'running', outcome: outcome.outcome });
        this.resolveWaiter(id);
      });
    }
    return outcome;
  }

  private markSettled(id: string): void {
    const runtime = this.runtimes.get(id);
    if (runtime && !runtime.settled) {
      runtime.settled = true;
      if (runtime.timer) clearTimeout(runtime.timer);
    }
  }

  // ---- status & result -----------------------------------------------------

  status(id: string): StatusView {
    const { task, status, queuedAt, startedAt, endedAt, cancellation } = this.require(id);
    const view: StatusView = {
      taskId: task.id,
      kind: task.kind,
      capabilityType: task.kind === 'common' ? 'common' : 'native',
      capabilityId: task.kind === 'common' ? task.type : task.capabilityId,
      provider: task.providerId,
      executionMode: task.executionMode,
      status,
      timeoutMs: task.timeoutMs,
    };
    if (task.kind === 'common') view.accessMode = task.accessMode;
    if (queuedAt !== undefined) view.queuedAt = queuedAt;
    if (startedAt !== undefined) view.startedAt = startedAt;
    if (endedAt !== undefined) view.completedAt = endedAt;
    if (cancellation !== undefined) view.cancellation = cancellation;
    return view;
  }

  result(id: string): ResultOutcome {
    const record = this.require(id);
    switch (record.status) {
      case 'completed':
        return { state: 'completed', result: record.result! };
      case 'failed':
      case 'timed_out':
      case 'cancelled':
        return {
          state: record.status,
          error: (record.error ?? new OrchestratorError('TASK_FAILED', 'Task failed')).toJSON(),
        };
      default:
        return { state: 'pending', status: record.status };
    }
  }

  private log(event: string, fields: Record<string, unknown>): void {
    this.logger?.info({ event, ...fields });
  }
}
