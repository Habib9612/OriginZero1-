export interface PricingTier {
  id: string;
  name: string;
  planCode: string;
  tagline: string;
  monthlyPrice: string;
  annualPrice: string;
  cadence: string;
  highlighted?: boolean;
  ctaLabel: string;
  features: string[];
  specs: {
    monthlyTokens: string;
    vaultStorage: string;
    spaces: string;
    connectors: string;
    sla: string;
  };
}

export const pricingTiers: PricingTier[] = [
  {
    id: 'free',
    name: 'Free',
    planCode: 'FREE',
    tagline: 'Explore the full intelligence pipeline with zero credit card required.',
    monthlyPrice: '$0',
    annualPrice: '$0',
    cadence: 'forever · free pilot',
    ctaLabel: 'Start Free Pilot',
    features: [
      '10,000 monthly inference tokens',
      '50 MB Raw Vault immutable storage',
      '1 governed Knowledge Space',
      '1 universal data connector',
      'Direct HTTP & GHOST web proxy access',
      'Community documentation & Discord',
    ],
    specs: {
      monthlyTokens: '10,000',
      vaultStorage: '50 MB',
      spaces: '1 space',
      connectors: '1 connector',
      sla: 'Best effort',
    },
  },
  {
    id: 'developer',
    name: 'Developer',
    planCode: 'DEVELOPER',
    tagline: 'For individual engineers and researchers building production RAG apps.',
    monthlyPrice: '$29',
    annualPrice: '$24',
    cadence: 'per seat / month billed annually',
    ctaLabel: 'Start Developer Plan',
    features: [
      '1,000,000 monthly inference tokens',
      '2 GB Raw Vault storage with SHA-256 verification',
      '5 governed Knowledge Spaces with RBAC',
      '3 universal connectors (Notion, GitHub, Drive)',
      'BM25 + Semantic Hybrid Retrieval with RRF',
      'Python & TypeScript SDK with streaming',
    ],
    specs: {
      monthlyTokens: '1,000,000',
      vaultStorage: '2 GB',
      spaces: '5 spaces',
      connectors: '3 connectors',
      sla: 'Standard (24h response)',
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    planCode: 'PRO',
    tagline: 'For fast-moving AI startups and engineering teams deploying autonomous agents.',
    monthlyPrice: '$79',
    annualPrice: '$64',
    cadence: 'per seat / month billed annually',
    highlighted: true,
    ctaLabel: 'Upgrade to Pro',
    features: [
      '5,000,000 monthly inference tokens',
      '10 GB Raw Vault storage with OCR extraction',
      '20 governed Knowledge Spaces with strict PII redaction',
      '10 universal connectors including Postgres & Slack',
      'Training Studio synthetic Q&A generation & JSONL export',
      'Model Evaluation suite with faithfulness & latency scoring',
      'Continuous ModelOps observability & drift alerts',
    ],
    specs: {
      monthlyTokens: '5,000,000',
      vaultStorage: '10 GB',
      spaces: '20 spaces',
      connectors: '10 connectors',
      sla: 'Priority (4h response)',
    },
  },
  {
    id: 'business',
    name: 'Business',
    planCode: 'BUSINESS',
    tagline: 'For growth companies scaling AI inference and knowledge pipelines across teams.',
    monthlyPrice: '$249',
    annualPrice: '$199',
    cadence: 'per organization / month billed annually',
    ctaLabel: 'Choose Business',
    features: [
      '25,000,000 monthly inference tokens',
      '50 GB Raw Vault storage with high-throughput extraction',
      'Unlimited governed Knowledge Spaces & Evidence lineage',
      'Unlimited universal connectors & real-time sync schedules',
      'BYOM Gateway (connect OpenAI, Anthropic, Gemini, Ollama)',
      '99.9% uptime SLA with automated failover routing',
      'Commercial usage metering with configurable spending caps',
    ],
    specs: {
      monthlyTokens: '25,000,000',
      vaultStorage: '50 GB',
      spaces: 'Unlimited',
      connectors: 'Unlimited',
      sla: '99.9% guaranteed uptime',
    },
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    planCode: 'ENTERPRISE',
    tagline: 'Dedicated VPC isolation, air-gapped deployments, and custom compliance SLAs.',
    monthlyPrice: 'Custom',
    annualPrice: 'Custom',
    cadence: 'custom annual contracts',
    ctaLabel: 'Contact Engineering',
    features: [
      'Custom token volumes with dedicated high-concurrency quotas',
      'Dedicated single-tenant vault with Bring-Your-Own-Key encryption',
      'Air-gapped on-premise Docker deployment bundle',
      'Custom schema extractors, webhooks & bespoke connectors',
      'Dedicated engineering Slack channel & 99.99% enterprise SLA',
      'SOC2 Type II, HIPAA, and GDPR audit readiness packages',
    ],
    specs: {
      monthlyTokens: 'Custom / Uncapped',
      vaultStorage: 'Custom TB+',
      spaces: 'Unlimited',
      connectors: 'Unlimited',
      sla: '99.99% dedicated SLA',
    },
  },
];

export const pricingNote = 'Transparent usage-based metering with automated spending caps. Zero surprise overages.';

