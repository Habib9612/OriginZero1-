export interface PricingTier {
  id: string;
  name: string;
  tagline: string;
  monthlyPrice: string;
  annualPrice: string;
  cadence: string;
  highlighted?: boolean;
  ctaLabel: string;
  features: string[];
}

export const pricingTiers: PricingTier[] = [
  {
    id: 'developer',
    name: 'Developer',
    tagline: 'For prototyping autonomous agents and evaluating routing behavior.',
    monthlyPrice: '$0',
    annualPrice: '$0',
    cadence: 'forever · 5,000 requests / mo',
    ctaLabel: 'Start Free Pilot',
    features: [
      '5,000 adaptive requests monthly',
      'Automatic GHOST, LITE, and EDGE routing',
      'Managed LIVE Chromium (500 pages / mo)',
      'Clean LLM-ready Markdown & JSON output',
      'SQLite & Firestore request audit logs',
    ],
  },
  {
    id: 'growth',
    name: 'Growth',
    tagline: 'For production AI agents operating across diverse web environments.',
    monthlyPrice: '$0.12',
    annualPrice: '$0.09',
    cadence: 'per 1,000 Tier 1 requests',
    highlighted: true,
    ctaLabel: 'Get Growth Access',
    features: [
      'GHOST & LITE: $0.12 / 1,000 requests',
      'EDGE semantic parse: $0.28 / 1,000 requests',
      'LIVE Chromium sandbox: $2.40 / 1,000 requests',
      '100 requests / sec burst concurrency',
      'Custom routing policies & telemetry traces',
      'Python sidecar (Trafilatura, Crawl4AI, Scrapling)',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Dedicated VPC isolation, custom SLAs, and high-concurrency fleets.',
    monthlyPrice: 'Custom',
    annualPrice: 'Custom',
    cadence: '10M+ monthly volume commitments',
    ctaLabel: 'Contact Engineering',
    features: [
      'Dedicated single-tenant Chromium clusters',
      'Private VPC peering & on-prem Docker bundle',
      'Custom residential & region-pinned egress',
      'Bespoke schema extractors & webhooks',
      'Dedicated engineering Slack & 99.95% SLA',
    ],
  },
];

export const pricingNote = 'Pay strictly for the execution layer each URL requires — zero idle browser seat minimums.';
