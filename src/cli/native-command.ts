import type { NativeCapabilityEngine, RunNativeParams } from '../core/capabilities/native-engine.js';
import { OrchestratorError, type OrchestratorErrorJSON } from '../core/errors/orchestrator-error.js';
import type { OrchestratorResult } from '../core/results/result.js';

export type NativeOutput =
  | { ok: true; result: OrchestratorResult }
  | { ok: false; error: OrchestratorErrorJSON };

interface ParsedNativeArgs {
  provider?: string;
  capability?: string;
  input?: unknown;
  allowWrite: boolean;
  allowUnredacted: boolean;
  background: boolean;
}

function parse(argv: string[]): ParsedNativeArgs {
  const parsed: ParsedNativeArgs = { allowWrite: false, allowUnredacted: false, background: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--allow-write') parsed.allowWrite = true;
    else if (flag === '--allow-unredacted') parsed.allowUnredacted = true;
    else if (flag === '--background') parsed.background = true;
    else if (flag === '--provider' && next !== undefined) (parsed.provider = next), i++;
    else if (flag === '--capability' && next !== undefined) (parsed.capability = next), i++;
    else if (flag === '--input' && next !== undefined) {
      try {
        parsed.input = JSON.parse(next);
      } catch {
        throw new OrchestratorError('INVALID_TASK', 'Malformed --input JSON');
      }
      i++;
    }
  }
  return parsed;
}

/**
 * Runs `/ai:native --provider <p> --capability <c> [--input <json>] [--allow-write]
 * [--allow-unredacted] [--background]`, returning a result or a typed error envelope.
 */
export async function runNativeCommand(
  argv: string[],
  engine: NativeCapabilityEngine,
): Promise<NativeOutput> {
  try {
    const args = parse(argv);
    if (!args.provider || !args.capability) {
      throw new OrchestratorError('INVALID_TASK', 'Missing required --provider and --capability');
    }
    const params: RunNativeParams = {
      providerId: args.provider,
      capabilityId: args.capability,
      executionMode: args.background ? 'background' : 'foreground',
      allowWrite: args.allowWrite,
      allowUnredacted: args.allowUnredacted,
      ...(args.input !== undefined ? { input: args.input } : {}),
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
