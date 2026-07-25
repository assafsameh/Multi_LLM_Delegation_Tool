import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import { ACCESS_MODES, type AccessMode } from '../core/capabilities/types.js';
import type {
  HandoffEngine,
  HandoffRequestMode,
  HandoffResult,
} from '../core/workflows/handoff-engine.js';
import type { WorkflowEngine } from '../core/workflows/workflow-engine.js';
import type { WorkflowResult } from '../core/workflows/workflow.js';

export type WorkflowOutput =
  | { ok: true; result: WorkflowResult | HandoffResult }
  | { ok: false; error: OrchestratorErrorJSON };

export interface WorkflowCommandDeps {
  workflowEngine: WorkflowEngine;
  handoffEngine: HandoffEngine;
}

const HANDOFF_MODES: HandoffRequestMode[] = [
  'auto',
  'context-only',
  'new-provider-session',
  'native-session-transfer',
];

interface ParsedArgs {
  workflowId: string;
  provider?: string;
  objective: string;
  access?: string;
  mode?: string;
  allowUnredacted: boolean;
  timeoutMs?: number;
  timeoutRaw?: string;
  verifyCommands: string[];
  verifyRequired: boolean;
  continueAfterFailure: boolean;
}

function parse(argv: string[]): ParsedArgs {
  const [workflowId = '', ...rest] = argv;
  const parsed: ParsedArgs = {
    workflowId,
    objective: '',
    allowUnredacted: false,
    verifyCommands: [],
    verifyRequired: false,
    continueAfterFailure: false,
  };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const next = rest[i + 1];
    if (flag === '--allow-unredacted') parsed.allowUnredacted = true;
    else if (flag === '--verify-required') parsed.verifyRequired = true;
    else if (flag === '--verify-continue-after-failure') parsed.continueAfterFailure = true;
    else if (flag === '--provider' && next !== undefined) (parsed.provider = next), i++;
    // --prompt (rescue) and --objective (handoff) are interchangeable problem/objective text.
    else if ((flag === '--objective' || flag === '--prompt') && next !== undefined) (parsed.objective = next), i++;
    else if (flag === '--access' && next !== undefined) (parsed.access = next), i++;
    else if (flag === '--mode' && next !== undefined) (parsed.mode = next), i++;
    else if (flag === '--verify-command' && next !== undefined) parsed.verifyCommands.push(next), i++;
    else if (flag === '--timeout-ms' && next !== undefined) {
      parsed.timeoutRaw = next;
      parsed.timeoutMs = Number(next);
      i++;
    }
  }
  return parsed;
}

function validate(args: ParsedArgs): void {
  if (!args.workflowId) throw new OrchestratorError('INVALID_TASK', 'Missing workflow id');
  if (!args.provider) throw new OrchestratorError('INVALID_TASK', 'Missing required --provider');
  if (!args.objective) {
    throw new OrchestratorError('INVALID_TASK', 'Missing required --prompt/--objective');
  }
  if (args.access !== undefined && !(ACCESS_MODES as readonly string[]).includes(args.access)) {
    throw new OrchestratorError('INVALID_TASK', `Invalid --access '${args.access}'`);
  }
  if (
    args.mode !== undefined &&
    !(HANDOFF_MODES as readonly string[]).includes(args.mode)
  ) {
    throw new OrchestratorError('INVALID_TASK', `Invalid --mode '${args.mode}'`);
  }
  if (
    args.timeoutRaw !== undefined &&
    (!Number.isInteger(args.timeoutMs) || (args.timeoutMs ?? 0) <= 0)
  ) {
    throw new OrchestratorError('INVALID_TASK', `Invalid --timeout-ms '${args.timeoutRaw}'`);
  }
}

/**
 * Runs `/ai:workflow <id> --provider <p> [...]`. Canonical generic surface — `handoff`
 * routes to the HandoffEngine, every other id to the generic WorkflowEngine. No
 * provider-specific command is the primary architecture.
 */
export async function runWorkflowCommand(
  argv: string[],
  deps: WorkflowCommandDeps,
): Promise<WorkflowOutput> {
  try {
    const args = parse(argv);
    validate(args);
    const provider = args.provider!;

    if (args.workflowId === 'handoff') {
      const result = await deps.handoffEngine.run({
        providerId: provider,
        objective: args.objective,
        ...(args.mode ? { mode: args.mode as HandoffRequestMode } : {}),
        ...(args.allowUnredacted ? { allowUnredacted: true } : {}),
        ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
      });
      return { ok: true, result };
    }

    const verification =
      args.verifyCommands.length > 0 || args.verifyRequired || args.continueAfterFailure
        ? {
            ...(args.verifyCommands.length > 0 ? { commands: args.verifyCommands } : {}),
            ...(args.verifyRequired ? { required: true } : {}),
            ...(args.continueAfterFailure ? { continueAfterFailure: true } : {}),
          }
        : undefined;

    const result = await deps.workflowEngine.run({
      workflowId: args.workflowId,
      providerId: provider,
      objective: args.objective,
      ...(args.access ? { accessMode: args.access as AccessMode } : {}),
      ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
      ...(verification ? { verification } : {}),
    });
    return { ok: true, result };
  } catch (e) {
    if (e instanceof OrchestratorError) return { ok: false, error: e.toJSON() };
    const wrapped = new OrchestratorError(
      'HOST_INTEGRATION_ERROR',
      e instanceof Error ? e.message : 'Unknown host error',
    );
    return { ok: false, error: wrapped.toJSON() };
  }
}
