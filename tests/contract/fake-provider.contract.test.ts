import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { runProviderContract } from './provider-contract.js';
import { runNativeCapabilityContract } from './native-capability-contract.js';

const make = () => new FakeProvider();

runProviderContract('FakeProvider', make);
runNativeCapabilityContract('FakeProvider', make);
