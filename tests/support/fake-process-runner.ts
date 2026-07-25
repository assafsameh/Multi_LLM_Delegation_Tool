import type {
  ProcessRunner,
  ProcResult,
  ProcRunOptions,
} from '../../src/core/verification/process-runner.js';

export type FakeProcResponder = (argv: string[], options: ProcRunOptions) => ProcResult;

const ok = (): ProcResult => ({ exitCode: 0, stdout: 'ok', stderr: '', timedOut: false, cancelled: false });

/** Deterministic process runner for verification tests. */
export class FakeProcessRunner implements ProcessRunner {
  readonly calls: string[][] = [];
  private readonly responder: FakeProcResponder;

  constructor(responder?: FakeProcResponder | Record<string, ProcResult>) {
    if (typeof responder === 'function') {
      this.responder = responder;
    } else if (responder) {
      const map = responder;
      this.responder = (argv) => map[argv.join(' ')] ?? ok();
    } else {
      this.responder = ok;
    }
  }

  async run(argv: string[], options: ProcRunOptions): Promise<ProcResult> {
    this.calls.push(argv);
    if (options.signal?.aborted) {
      return { exitCode: null, stdout: '', stderr: '', timedOut: false, cancelled: true };
    }
    return this.responder(argv, options);
  }
}

export const passResult = (): ProcResult => ok();
export const failResult = (): ProcResult => ({
  exitCode: 1,
  stdout: '',
  stderr: '1 test failed',
  timedOut: false,
  cancelled: false,
});
