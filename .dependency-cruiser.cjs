/**
 * Enforces Constitution Principle II — Host & Provider Independence.
 * The core must not depend on providers, hosts, or transports.
 */
module.exports = {
  forbidden: [
    {
      name: 'core-independent',
      severity: 'error',
      comment:
        'src/core must not import from providers/, hosts/, or transports/ (Constitution II).',
      from: { path: '^src/core' },
      to: { path: '^src/(providers|hosts|transports)' },
    },
    {
      name: 'no-provider-to-host',
      severity: 'error',
      comment: 'Provider adapters must not depend on host adapters.',
      from: { path: '^src/providers' },
      to: { path: '^src/hosts' },
    },
    {
      name: 'no-host-to-provider',
      severity: 'error',
      comment: 'Host adapters must not depend on provider adapters.',
      from: { path: '^src/hosts' },
      to: { path: '^src/providers' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { extensions: ['.ts', '.js'] },
  },
};
