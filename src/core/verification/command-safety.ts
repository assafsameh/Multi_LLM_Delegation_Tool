import path from 'node:path';
import { OrchestratorError } from '../errors/orchestrator-error.js';

/** Shell metacharacters that could chain/redirect/interpolate — rejected outright. */
const SHELL_META = /[;&|`><]|\$\(|\$\{/;

/** High-signal destructive command patterns (deny list; not a full sandbox). */
const DESTRUCTIVE = [
  /\brm\s+-[a-z]*r/i,
  /\bgit\s+reset\s+--hard/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bmkfs\b/i,
  /\bformat\b/i,
  /\bdel\s+\/s/i,
  /\b:\(\)\s*\{/, // fork bomb
];

/**
 * Parses a verification command into argv WITHOUT a shell, rejecting shell
 * metacharacters and known-destructive commands. This is a bounded safety policy, not a
 * sandbox — process isolation remains bounded by the host environment.
 */
export function parseSafeCommand(command: string): string[] {
  const trimmed = command.trim();
  if (!trimmed) throw new OrchestratorError('INVALID_TASK', 'Empty verification command');
  if (SHELL_META.test(trimmed)) {
    throw new OrchestratorError('INVALID_TASK', `Command contains shell metacharacters: '${command}'`);
  }
  for (const rule of DESTRUCTIVE) {
    if (rule.test(trimmed)) {
      throw new OrchestratorError('INVALID_TASK', `Refusing potentially destructive command: '${command}'`);
    }
  }
  const argv = trimmed.split(/\s+/);
  if (argv.length === 0 || !argv[0]) {
    throw new OrchestratorError('INVALID_TASK', 'Empty verification command');
  }
  return argv;
}

/** Rejects a working directory outside the approved workspace root. */
export function assertWithinWorkspace(workspaceRoot: string, cwd: string): void {
  const root = path.resolve(workspaceRoot);
  const dir = path.resolve(cwd);
  const rel = path.relative(root, dir);
  if (rel !== '' && (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))) {
    throw new OrchestratorError(
      'INVALID_TASK',
      `Working directory '${cwd}' is outside the workspace '${workspaceRoot}'`,
    );
  }
}
