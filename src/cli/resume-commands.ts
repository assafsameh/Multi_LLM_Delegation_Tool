import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import { ACCESS_MODES, type AccessMode } from '../core/capabilities/types.js';
import { assessResume } from '../core/workflows/resume/resume-assessment.js';
import { buildResumePlan } from '../core/workflows/resume/resume-planner.js';
import { resolveInterruptedWrite } from '../core/workflows/resume/resolve-interruption.js';
import type { WorkflowRunStore } from '../core/persistence/workflow-run-store.js';
import type { WorkflowRegistry } from '../core/workflows/workflow-registry.js';
import type { WorkflowEngine } from '../core/workflows/workflow-engine.js';
import type { WorkflowResult } from '../core/workflows/workflow.js';

export interface ResumeCommandDeps {
  runStore: WorkflowRunStore;
  workflows: WorkflowRegistry;
  workflowEngine: WorkflowEngine;
  leaseOwnerId: string;
}

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: OrchestratorErrorJSON };

function fail(e: unknown): Err {
  if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
  return {
    ok: false,
    error: new OrchestratorError(
      'HOST_INTEGRATION_ERROR',
      e instanceof Error ? e.message : 'error',
    ).toJSON(),
  };
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function flags(argv: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[++i]!);
  }
  return out;
}

/** `/ai:workflow resume-plan <id>` — inspect the deterministic plan without executing. */
export function runResumePlanCommand(
  argv: string[],
  deps: ResumeCommandDeps,
): Ok<{ assessment: unknown; plan?: unknown }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const run = deps.runStore.getRun(id);
    if (!run) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    const def = deps.workflows.require(run.workflowId);
    const assessment = assessResume(run, def);
    if (assessment.status !== 'resumable') return { ok: true, assessment };
    return { ok: true, assessment, plan: buildResumePlan(run, def, assessment) };
  } catch (e) {
    return fail(e);
  }
}

/** `/ai:workflow resume <id> [--access <mode>]` — continue the SAME run. */
export async function runResumeCommand(
  argv: string[],
  deps: ResumeCommandDeps,
): Promise<Ok<{ result: WorkflowResult }> | Err> {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const access = flag(argv, '--access');
    if (access !== undefined && !(ACCESS_MODES as readonly string[]).includes(access)) {
      throw new OrchestratorError('INVALID_TASK', `Invalid --access '${access}'`);
    }
    const result = await deps.workflowEngine.resume(id, {
      ...(access ? { accessMode: access as AccessMode } : {}),
    });
    return { ok: true, result };
  } catch (e) {
    return fail(e);
  }
}

/**
 * `/ai:workflow resolve-interruption <id> --write-outcome <applied|not-applied|unknown>
 *   [--evidence <text>]...`
 */
export function runResolveInterruptionCommand(
  argv: string[],
  deps: ResumeCommandDeps,
): Ok<{ run: unknown }> | Err {
  try {
    const id = argv[0];
    if (!id) throw new OrchestratorError('INVALID_TASK', 'Missing required <workflowRunId>');
    const outcome = flag(argv, '--write-outcome');
    if (outcome !== 'applied' && outcome !== 'not-applied' && outcome !== 'unknown') {
      throw new OrchestratorError(
        'INVALID_TASK',
        `--write-outcome must be applied|not-applied|unknown`,
      );
    }
    const run = deps.runStore.getRun(id);
    if (!run) throw new OrchestratorError('INVALID_TASK', `Unknown workflow run '${id}'`);
    const resolved = resolveInterruptedWrite(run, {
      writeOutcome: outcome,
      evidence: flags(argv, '--evidence'),
      ownerId: deps.leaseOwnerId,
    });
    deps.runStore.updateRun(resolved);
    return { ok: true, run: { workflowRunId: resolved.workflowRunId, resolution: resolved.resolution } };
  } catch (e) {
    return fail(e);
  }
}
