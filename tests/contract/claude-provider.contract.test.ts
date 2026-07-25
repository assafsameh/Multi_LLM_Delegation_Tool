import { ClaudeProvider } from '../../src/providers/claude/claude-provider.js';
import { FakeCliRunner } from '../support/fake-cli-runner.js';
import { runProviderContract } from './provider-contract.js';
import { runNativeCapabilityContract } from './native-capability-contract.js';

const make = () =>
  new ClaudeProvider(
    new FakeCliRunner({ responder: () => ({ stdout: 'ok', stderr: '', exitCode: 0 }) }),
  );

runProviderContract('ClaudeProvider', make);
runNativeCapabilityContract('ClaudeProvider', make);
