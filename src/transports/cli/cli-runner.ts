import { execa } from 'execa';

export interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CliExecOptions {
  input?: string;
  cwd?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Abstraction over a CLI binary so providers stay transport-agnostic and testable. */
export interface CliRunner {
  readonly bin: string;
  exists(): Promise<boolean>;
  exec(args: string[], options?: CliExecOptions): Promise<CliResult>;
}

/** Real runner backed by `execa`. Exercised by opt-in live tests, not core CI. */
export class ExecaCliRunner implements CliRunner {
  constructor(readonly bin: string) {}

  async exists(): Promise<boolean> {
    try {
      await execa(this.bin, ['--version'], { reject: false });
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') return false;
      return true;
    }
  }

  async exec(args: string[], options: CliExecOptions = {}): Promise<CliResult> {
    const result = await execa(this.bin, args, {
      reject: false,
      // Close the child's stdin when we have nothing to pipe, so agent CLIs
      // (e.g. `claude -p`, `codex exec`) do not block waiting for stdin/EOF.
      ...(options.input !== undefined ? { input: options.input } : { stdin: 'ignore' }),
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.signal !== undefined ? { cancelSignal: options.signal } : {}),
      ...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
    });
    return {
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      exitCode: result.exitCode ?? 0,
    };
  }
}
