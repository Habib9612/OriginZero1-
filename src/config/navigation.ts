export interface NavItem {
  label: string;
  href: string;
  description?: string;
  badge?: string;
  icon?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const headerNavGroups: NavGroup[] = [
  {
    label: 'Product',
    items: [
      {
        label: 'AI Model Intelligence',
        href: '/product/model-intelligence',
        description: 'Connect private data, Knowledge Spaces, and AI models with governance.',
        badge: 'Core',
      },
      {
        label: 'Web Intelligence',
        href: '/product/web-intelligence',
        description: 'High-speed retrieval across GHOST cache, direct HTTP, and sandboxes.',
      },
      {
        label: 'Temporal Intelligence',
        href: '/product/temporal-intelligence',
        description: 'Preserve historical snapshots, detect content drift, and inspect diffs.',
      },
      {
        label: 'Universal Connectors',
        href: '/product/connectors',
        description: 'Sync Google Drive, Notion, Slack, GitHub, SharePoint, Postgres, and REST.',
      },
      {
        label: 'Raw Vault & Extraction',
        href: '/product/data-vault',
        description: 'Immutable artifact storage, SHA-256 integrity, OCR, and document parsing.',
      },
      {
        label: 'Knowledge Spaces',
        href: '/product/knowledge-spaces',
        description: 'Governed spaces with access control, redaction, and training consent.',
      },
      {
        label: 'Hybrid Retrieval Engine',
        href: '/product/retrieval-engine',
        description: 'BM25 lexical ranking, semantic vector search, RRF, and evidence lineage.',
      },
      {
        label: 'Grounded AI Workspace',
        href: '/product/ai-workspace',
        description: 'Multi-turn chat with citation verification and confidence abstention.',
      },
      {
        label: 'Training Studio',
        href: '/product/training-studio',
        description: 'Synthetic Q&A dataset generation and JSONL/Parquet exports.',
      },
      {
        label: 'Model Evaluation',
        href: '/product/evaluation',
        description: 'Faithfulness, relevance, latency, and cost benchmarking.',
      },
      {
        label: 'Continuous ModelOps',
        href: '/product/model-ops',
        description: 'Observability traces, freshness monitoring, and proactive SLA alerts.',
      },
    ],
  },
  {
    label: 'Developers',
    items: [
      {
        label: 'Unified REST API',
        href: '/api',
        description: 'Full REST endpoint reference for web, vault, spaces, and inference.',
      },
      {
        label: 'MCP Protocol Server',
        href: '/mcp',
        description: 'MCP server for Claude Desktop, Cursor, and AI agents.',
      },
      {
        label: 'TypeScript SDK',
        href: '/developers/typescript-sdk',
        description: 'Official typed client for Node.js, Next.js, and browser runtimes.',
      },
      {
        label: 'Python SDK',
        href: '/developers/python-sdk',
        description: 'Official zero-dependency Python 3 client for AI pipelines.',
      },
      {
        label: 'OpenAPI 3.1 Explorer',
        href: '/developers/api-explorer',
        description: 'Interactive schema explorer with runnable request builders.',
      },
      {
        label: 'Documentation',
        href: '/docs',
        description: 'Architecture overviews, security guides, and quickstart tutorials.',
      },
    ],
  },
  {
    label: 'Resources',
    items: [
      {
        label: 'Pricing & Tiers',
        href: '/pricing',
        description: 'Transparent usage-based and subscription plans with spending caps.',
      },
      {
        label: 'Enterprise Use Cases',
        href: '/resources/use-cases',
        description: 'RAG search, internal knowledge management, and autonomous agents.',
      },
      {
        label: 'Security & Trust',
        href: '/resources/security',
        description: 'Zero credential exposure, blocks private addresses, access controls, and audit logs.',
      },
    ],
  },
];

// Flat fallback for mobile and simple nav
export const mainNav: NavItem[] = [
  { label: 'Model Intelligence', href: '/product/model-intelligence' },
  { label: 'Web Intelligence', href: '/product/web-intelligence' },
  { label: 'API & MCP', href: '/api' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Docs', href: '/docs' },
];

export interface FooterGroup {
  title: string;
  items: NavItem[];
}

export const footerNav: FooterGroup[] = [
  {
    title: 'Intelligence Engines',
    items: [
      { label: 'AI Model Intelligence', href: '/product/model-intelligence' },
      { label: 'Web Intelligence', href: '/product/web-intelligence' },
      { label: 'Temporal Intelligence', href: '/product/temporal-intelligence' },
      { label: 'Universal Connectors', href: '/product/connectors' },
      { label: 'Raw Vault Storage', href: '/product/data-vault' },
      { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
    ],
  },
  {
    title: 'Capabilities & Tools',
    items: [
      { label: 'Hybrid Retrieval Engine', href: '/product/retrieval-engine' },
      { label: 'Grounded AI Workspace', href: '/product/ai-workspace' },
      { label: 'Training Studio', href: '/product/training-studio' },
      { label: 'Model Evaluation Suite', href: '/product/evaluation' },
      { label: 'Continuous ModelOps', href: '/product/model-ops' },
      { label: 'Enterprise Pricing', href: '/pricing' },
    ],
  },
  {
    title: 'Developers',
    items: [
      { label: 'Unified REST API', href: '/api' },
      { label: 'MCP Protocol Server', href: '/mcp' },
      { label: 'TypeScript SDK', href: '/developers/typescript-sdk' },
      { label: 'Python SDK', href: '/developers/python-sdk' },
      { label: 'OpenAPI 3.1 Spec', href: '/openapi.json' },
      { label: 'Developer Documentation', href: '/docs' },
    ],
  },
  {
    title: 'Enterprise & Legal',
    items: [
      { label: 'Trust Center', href: '/trust' },
      { label: 'Enterprise Security', href: '/resources/security' },
      { label: 'Customer Use Cases', href: '/resources/use-cases' },
      { label: 'Sign In / Register', href: '/login' },
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
      { label: 'Acceptable Use', href: '/acceptable-use' },
    ],
  },
  {
    title: 'AI Discovery',
    items: [
      { label: 'llms.txt', href: '/llms.txt' },
      { label: 'llms-full.txt', href: '/llms-full.txt' },
      { label: 'agents.json', href: '/agents.json' },
      { label: 'MCP Descriptor', href: '/.well-known/mcp.json' },
      { label: 'Sitemap', href: '/sitemap.xml' },
    ],
  },
];
