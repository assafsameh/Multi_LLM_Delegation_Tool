import { KimiProvider } from '../../src/providers/kimi/kimi-provider.js';
import { FakeHttpTransport } from '../support/fake-http-transport.js';
import { runProviderContract } from './provider-contract.js';
import { runNativeCapabilityContract } from './native-capability-contract.js';

const make = () => new KimiProvider(new FakeHttpTransport(), { apiKey: 'test-key' });

runProviderContract('KimiProvider', make);
runNativeCapabilityContract('KimiProvider', make);
