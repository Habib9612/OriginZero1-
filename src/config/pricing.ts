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
    monthlyRequests: string;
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
      '10,000 web retrievals / mo',
      '250,000 monthly AI usage (tokens)',
      '50 MB tamper-proof file storage',
      '1 governed Knowledge Space',
      '1 data connector',
      'Direct HTTP & cached web retrieval',
      'Community documentation & Discord',
    ],
    specs: {
      monthlyRequests: '10,000',
      monthlyTokens: '250,000',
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
      '75,000 web retrievals / mo',
      '2,000,000 monthly AI usage (tokens)',
      '2 GB file storage with tamper-proof hashing',
      '5 governed Knowledge Spaces with access controls',
      '3 data connectors (Notion, GitHub, Drive)',
      'Keyword + semantic search across your data',
      'Python & TypeScript SDK with streaming',
    ],
    specs: {
      monthlyRequests: '75,000',
      monthlyTokens: '2,000,000',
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
      '250,000 web retrievals / mo',
      '10,000,000 monthly AI usage (tokens)',
      '10 GB file storage with OCR extraction',
      '20 governed Knowledge Spaces with PII redaction',
      '10 data connectors including Postgres & Slack',
      'Training Studio Q&A generation & JSONL export',
      'Model evaluations with accuracy & latency scoring',
      'Continuous monitoring & drift alerts',
    ],
    specs: {
      monthlyRequests: '250,000',
      monthlyTokens: '10,000,000',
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
      '1,500,000 web retrievals / mo',
      '50,000,000 monthly AI usage (tokens)',
      '50 GB file storage with high-throughput extraction',
      'Unlimited governed Knowledge Spaces & source lineage',
      'Unlimited data connectors & real-time sync schedules',
      'Connect your own models (OpenAI, Anthropic, Gemini, Ollama)',
      '99.9% uptime SLA with automated failover routing',
      'Usage metering with configurable spending caps',
    ],
    specs: {
      monthlyRequests: '1,500,000',
      monthlyTokens: '50,000,000',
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
    tagline: 'Run everything in your private cloud or fully offline, with custom compliance SLAs.',
    monthlyPrice: 'Custom',
    annualPrice: 'Custom',
    cadence: 'custom annual contracts',
    ctaLabel: 'Contact Enterprise Sales',
    features: [
      '25,000,000+ web retrievals / mo & 500,000,000+ tokens',
      'Dedicated storage protected with your own encryption keys',
      'Private cloud or fully offline deployment bundle',
      'Custom schema extractors, webhooks & bespoke connectors',
      'Dedicated engineering Slack channel & 99.99% enterprise SLA',
      'SOC2 Type II, HIPAA, and GDPR audit readiness packages',
    ],
    specs: {
      monthlyRequests: '25,000,000+',
      monthlyTokens: '500,000,000+',
      vaultStorage: 'Custom TB+',
      spaces: 'Unlimited',
      connectors: 'Unlimited',
      sla: '99.99% dedicated SLA',
    },
  },
];

export const pricingNote = 'Transparent usage-based metering with automated spending caps. Zero surprise overages.';

