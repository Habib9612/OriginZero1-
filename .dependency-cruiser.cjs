/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-ui-to-server',
      severity: 'error',
      comment:
        'Frontend code under src/ must communicate with the backend over HTTP/API routes and never import server/ modules directly.',
      from: { path: '^src/' },
      to: { path: '^(server/|server\\.ts$)' },
    },
    {
      name: 'no-circular',
      severity: 'warn',
      comment:
        'Circular dependencies complicate builds and maintenance; load-bearing server/intelligence, server/model-intelligence, and auth cycles must be resolved.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'info',
      comment: 'Informational orphan module check.',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig\\.json$',
          '^src/__tests__/',
          '^tests/',
          '^scripts/',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: ['^node_modules/', '^dist/', '^dist-server/', '^python-engine/', '^data/'],
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      mainFields: ['main', 'types', 'typings'],
    },
    reporterOptions: {
      text: {
        highlightFocused: true,
      },
    },
  },
};
