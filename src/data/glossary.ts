/**
 * Shared plain-language product & navigation labels.
 * Keeps marketing pages, developer docs, Agent Console (/console), and Model Studio (/studio) aligned.
 */
export const PUBLIC_LABELS = {
  // Navigation groups
  groupDataAndModels: 'Your data & models',
  groupWebRetrieval: 'Web retrieval',
  groupForDevelopers: 'For developers',

  // Model Studio (/studio)
  modelOverview: 'Overview: your data',
  connectors: 'Connect data sources',
  vault: 'Document vault',
  spaces: 'Knowledge spaces',
  retrieval: 'Search playground',
  models: 'Your AI models',
  workspace: 'Chat with your data',
  training: 'Datasets & fine-tuning',
  evaluation: 'Evaluate models',
  modelops: 'Monitor in production',
  temporal: 'Page change history',

  // Agent Console (/console)
  siteIntelligence: 'Site intelligence',
  speedBenchmarks: 'Speed benchmarks',
  mcpForAgents: 'MCP for AI agents',
  integrations: 'Integrations',
  aiDiscovery: 'AI discovery files',
  adminBilling: 'Admin: billing',
} as const;
