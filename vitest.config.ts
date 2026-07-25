import { defineConfig } from 'vitest/config';

const includeIntegration = process.env.INTEGRATION === '1';

export default defineConfig({
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'tests/contract/**/*.test.ts',
      ...(includeIntegration ? ['tests/integration/**/*.test.ts'] : []),
    ],
    environment: 'node',
  },
});
