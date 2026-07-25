import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import { runProviderContract } from './provider-contract.js';
import { runNativeCapabilityContract } from './native-capability-contract.js';

const make = () =>
  new CodexProvider(
    new FakeCliRunner({ responder: () => ({ stdout: 'ok', stderr: '', exitCode: 0 }) }),
  );

runProviderContract('CodexProvider', make);
runNativeCapabilityContract('CodexProvider', make);
