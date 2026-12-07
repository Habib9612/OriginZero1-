import { Cpu, Database, Globe, Layers, ShieldCheck, type LucideIcon } from 'lucide-react';

export const heroData = {
  eyebrow: 'Web Access Infrastructure for AI Agents',
  title: 'Give your AI agents the power to access the web.',
  description:
    'One unified API across edge caching, direct HTTP streaming, Python semantic extraction, and managed Chromium sandboxes. Built to eliminate unnecessary browser execution.',
  highlights: [
    '84% lower compute spend across agent workloads',
    'Sub-second Markdown & structured JSON output',
  ],
} as const;

export const ecosystemTitle = 'Engineered for modern agent frameworks and extraction runtimes';

export const ecosystemStack = [
  'LangChain',
  'LlamaIndex',
  'CrewAI',
  'Vercel AI SDK',
  'Anthropic MCP',
  'Playwright',
  'Trafilatura',
  'Crawl4AI',
] as const;

export type FeatureVisual = 'routing' | 'cache' | 'python' | 'browser' | 'security';

export interface FeatureItem {
  title: string;
  description: string;
  icon: LucideIcon;
  visual: FeatureVisual;
}

export const featuresData: {
  eyebrow: string;
  title: string;
  description: string;
  items: FeatureItem[];
} = {
  eyebrow: 'Capabilities',
  title: 'One platform. Every way to access the web.',
  description:
    'Instead of booting an isolated Chromium container for every URL, OriginZero evaluates origin headers, feeds, and DOM complexity before selecting the lightest execution layer.',
  items: [
    {
      title: 'Adaptive 4-tier routing engine',
      description:
        'Routes every request automatically between GHOST cache, LITE HTTP streams, EDGE readability extraction, and LIVE Chromium based on page complexity and your cost or freshness policy.',
      icon: Cpu,
      visual: 'routing',
    },
    {
      title: 'GHOST cache & HTTP 304 validation',
      description:
        'Tenant-partitioned Valkey and bounded LRU caching with conditional If-None-Match revalidation refreshes unchanged documentation in 1 millisecond.',
      icon: Database,
      visual: 'cache',
    },
    {
      title: 'Python extraction sidecar',
      description:
        'Authenticated internal microservice running Trafilatura, Crawl4AI, and Scrapling for high-precision article distillation and resilience.',
      icon: Layers,
      visual: 'python',
    },
    {
      title: 'Isolated LIVE Chromium sandboxes',
      description:
        'Ephemeral Playwright BrowserContexts spin up exclusively for client-rendered SPAs, stripping heavy media assets while waiting for DOM hydration.',
      icon: Globe,
      visual: 'browser',
    },
    {
      title: 'Socket-level SSRF protection',
      description:
        'DNS pinning and in-browser subrequest firewalls block private IPv4/IPv6 ranges, cloud metadata endpoints, and unsafe redirects before packets leave.',
      icon: ShieldCheck,
      visual: 'security',
    },
  ],
};

export const benchmarkStats = [
  { value: '84%', label: 'Lower browser compute spend' },
  { value: '145 ms', label: 'Median extraction latency' },
  { value: '85%', label: 'Requests resolved without Chromium' },
  { value: '1 ms', label: 'GHOST HTTP 304 revalidation' },
] as const;

export const testimonialsData = {
  eyebrow: 'Production Benchmarks',
  title: 'Built for teams running real agent fleets.',
  items: [
    {
      quote:
        'Moving our research agents from raw headless Chrome pools to OriginZero cut our monthly browser bill by 81% while dropping p50 page retrieval from 1.9 seconds to 140 milliseconds.',
      name: 'David Chen',
      role: 'Staff Infrastructure Engineer',
      company: 'Meridian Search Systems',
    },
    {
      quote:
        'Our agents poll hundreds of changelogs and documentation sites hourly. GHOST 304 revalidation and native RSS feed upgrades eliminated 90% of redundant scrapes overnight.',
      name: 'Elena Rostova',
      role: 'Head of AI Engineering',
      company: 'Kestrel Labs',
    },
    {
      quote:
        'Having socket-level SSRF guards built into both direct HTTP streaming and Playwright subrequests let us pass enterprise security review without maintaining a custom egress proxy.',
      name: 'Marcus Vance',
      role: 'Principal Security Architect',
      company: 'Northstar Automation',
    },
  ],
};

export const faqData = {
  eyebrow: 'FAQ',
  title: 'Technical answers before you integrate.',
  description:
    'Everything engineering teams ask about OriginZero routing policies, Python sidecar extraction, security isolation, and persistence.',
  items: [
    {
      question: 'How does OriginZero avoid spinning up a headless browser on most requests?',
      answer:
        'When a URL arrives, the Intelligence Engine checks tenant-scoped GHOST cache first, probes origin profiles and native RSS/Atom feeds via LITE undici streaming, and scores raw HTML with EDGE Mozilla Readability. Only when an empty client-side shell (such as React or Next.js CSR hydration) is detected does it escalate to an isolated LIVE Chromium context.',
    },
    {
      question: 'Can I control cost, latency, or freshness per request?',
      answer:
        'Yes. Every POST /api/retrieve call accepts a policy parameter: balanced (default adaptive escalation), lowest_cost (forbids browser execution), lowest_latency (prioritizes GHOST cache or sub-400ms HTTP), and max_freshness (bypasses cache for live monitoring).',
    },
    {
      question: 'How does the Python retrieval microservice fit into the stack?',
      answer:
        'OriginZero runs a dedicated FastAPI/Uvicorn Python engine over an authenticated internal HTTP boundary. It exposes Trafilatura, Crawl4AI, and Scrapling so Node.js orchestrates routing, SSRF checks, and caching while Python handles specialized extraction when needed.',
    },
    {
      question: 'What security protections prevent SSRF inside agent-supplied URLs?',
      answer:
        'Every outbound request validates resolved DNS addresses at the socket level against loopback, link-local, RFC1918 private networks, and cloud metadata IPs before connecting. Inside LIVE Playwright sessions, context.route inspects and blocks private subrequests and heavy binary media.',
    },
    {
      question: 'How are API keys and request history persisted?',
      answer:
        'OriginZero persists tenants, HMAC-hashed API keys, revocations, retrieval logs, domain profiles, and waitlist entries in SQLite with automated snapshot backups, and synchronizes authenticated developer sessions directly with Firebase Firestore.',
    },
  ],
};

export const ctaData = {
  title: 'Put intelligent web access behind one API.',
  description:
    'Request pilot credentials for your autonomous agent pipelines. Includes 5,000 monthly evaluation requests across all four execution tiers.',
} as const;
