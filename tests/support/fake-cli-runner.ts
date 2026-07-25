import type { CliExecOptions, CliResult, CliRunner } from '../../src/transports/cli/cli-runner.js';

export interface FakeCall {
  args: string[];
  options: CliExecOptions;
}

export type Responder = (args: string[], options: CliExecOptions) => CliResult | Promise<CliResult>;

/** Deterministic CLI runner for credential-free provider tests. */
export class FakeCliRunner implements CliRunner {
  readonly bin: string;
  readonly calls: FakeCall[] = [];
  private present: boolean;
  private responder: Responder;

  constructor(opts: { bin?: string; present?: boolean; responder?: Responder } = {}) {
    this.bin = opts.bin ?? 'fake-bin';
    this.present = opts.present ?? true;
    this.responder =
      opts.responder ?? (() => ({ stdout: 'ok', stderr: '', exitCode: 0 }));
  }

  setPresent(present: boolean): void {
    this.present = present;
  }

  async exists(): Promise<boolean> {
    return this.present;
  }

  async exec(args: string[], options: CliExecOptions = {}): Promise<CliResult> {
    this.calls.push({ args, options });
    return this.responder(args, options);
  }
}
