import type { CommonCapabilityEngine, RunCommonParams } from '../core/capabilities/common-engine.js';
import {
  COMMON_CAPABILITY_IDS,
  type AccessMode,
  type CommonCapabilityId,
} from '../core/capabilities/types.js';
import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import type { OrchestratorResult } from '../core/results/result.js';

export type CliOutput =
  | { ok: true; result: OrchestratorResult }
  | { ok: false; error: OrchestratorErrorJSON };

interface ParsedArgs {
  command: string;
  provider?: string;
  objective: string;
  access?: string;
  background: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const [command = '', ...rest] = argv;
  const parsed: ParsedArgs = { command, objective: '', background: false };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const next = rest[i + 1];
    if (flag === '--background') parsed.background = true;
    else if (flag === '--provider' && next !== undefined) (parsed.provider = next), i++;
    else if (flag === '--objective') (parsed.objective = next ?? ''), i++;
    else if (flag === '--access' && next !== undefined) (parsed.access = next), i++;
  }
  return parsed;
}

function isCommonCapability(command: string): command is CommonCapabilityId {
  return (COMMON_CAPABILITY_IDS as readonly string[]).includes(command);
}

/**
 * Maps a parsed common-capability command to an engine call, always returning a
 * result envelope or a typed error envelope (contracts/host-commands.md).
 */
export async function runCommonCommand(
  argv: string[],
  engine: CommonCapabilityEngine,
): Promise<CliOutput> {
  const args = parseArgs(argv);
  try {
    if (!isCommonCapability(args.command)) {
      throw new OrchestratorError('INVALID_TASK', `Unknown command '${args.command}'`);
    }
    if (!args.provider) {
      throw new OrchestratorError('INVALID_TASK', 'Missing required --provider');
    }
    const params: RunCommonParams = {
      type: args.command,
      providerId: args.provider,
      objective: args.objective,
      executionMode: args.background ? 'background' : 'foreground',
      ...(args.access ? { accessMode: args.access as AccessMode } : {}),
    };
    const result = await engine.run(params);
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
