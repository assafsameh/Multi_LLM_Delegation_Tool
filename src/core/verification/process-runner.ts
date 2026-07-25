import { execa } from 'execa';

export interface ProcResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
}

export interface ProcRunOptions {
  cwd: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Runs a resolved argv directly (no shell). Injected so tests stay deterministic. */
export interface ProcessRunner {
  run(argv: string[], options: ProcRunOptions): Promise<ProcResult>;
}

/** Real runner backed by `execa` with `shell: false`. Exercised by opt-in live tests. */
export class ExecaProcessRunner implements ProcessRunner {
  async run(argv: string[], options: ProcRunOptions): Promise<ProcResult> {
    const [command, ...args] = argv;
    const result = await execa(command!, args, {
      cwd: options.cwd,
      shell: false,
      reject: false,
      stdin: 'ignore',
      ...(options.signal ? { cancelSignal: options.signal } : {}),
      ...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
    });
    return {
      exitCode: result.exitCode ?? null,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      timedOut: result.timedOut === true,
      cancelled: result.isCanceled === true,
    };
  }
}
