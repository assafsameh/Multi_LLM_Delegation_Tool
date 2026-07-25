import { GlmProvider } from '../../src/providers/glm/glm-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';
import { runProviderContract } from './provider-contract.js';
import { runNativeCapabilityContract } from './native-capability-contract.js';

const make = () => new GlmProvider(new FakeHttpTransport(), { apiKey: 'test-key' });

runProviderContract('GlmProvider', make);
runNativeCapabilityContract('GlmProvider', make);
