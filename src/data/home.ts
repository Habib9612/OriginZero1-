import {
  Cpu,
  Database,
  Globe,
  Layers,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

export type FeatureVisual = 'routing' | 'cache' | 'python' | 'browser' | 'security';

export interface FeatureItem {
  icon: LucideIcon;
  title: string;
  description: string;
  visual: FeatureVisual;
}

export interface TestimonialItem {
  quote: string;
  name: string;
  role: string;
  company: string;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const heroData = {
  eyebrow: 'Autonomous Retrieval Infrastructure',
  title: 'Web Access Infrastructure for AI Agents',
  description:
    'Give your AI agents the power to access the web. Adaptive retrieval across GHOST caching, LITE feeds, EDGE extraction, and LIVE Chromium sandboxes.',
  highlights: [
    'Sub-millisecond GHOST cache hits',
    '85% browser execution avoidance',
    'Offline Python extraction rescue adapters',
    'Playwright sandbox isolation & DNS pinning',
  ],
};

export const ecosystemTitle = 'Built for Autonomous Agents & Production Pipelines';

export const ecosystemStack = [
  'LangChain',
  'LlamaIndex',
  'CrewAI',
  'AutoGen',
  'FastAPI',
  'Playwright',
  'Trafilatura',
  'OpenAI',
];

export const featuresData: {
  eyebrow: string;
  title: string;
  description: string;
  items: FeatureItem[];
} = {
  eyebrow: 'Architectural Capabilities',
  title: 'Engineered for Agentic Scale and Uncompromised Speed',
  description:
    'OriginZero replaces brute-force headless browser scraping with a precision 4-tier retrieval pipeline that drops compute costs by up to 85%.',
  items: [
    {
      icon: Layers,
      title: 'Adaptive 4-Tier Dispatch',
      description:
        'Requests automatically evaluate GHOST caching, LITE HTTP feeds, EDGE Readability, and LIVE Chromium sandboxes based on destination telemetry.',
      visual: 'routing',
    },
    {
      icon: Database,
      title: 'GHOST Conditional Caching',
      description:
        'Zero-byte payload validation using origin ETag and Last-Modified headers with sub-millisecond local responses.',
      visual: 'cache',
    },
    {
      icon: Cpu,
      title: 'Isolated Python Rescue Engine',
      description:
        'High-fidelity offline extraction adapters (Trafilatura & Scrapling) with bounded execution time and zero egress.',
      visual: 'python',
    },
    {
      icon: Globe,
      title: 'Sandboxed LIVE Chromium',
      description:
        'Headless Chromium contexts allocated only when client-side hydration or anti-bot evaluation is strictly required.',
      visual: 'browser',
    },
    {
      icon: ShieldCheck,
      title: 'Hardened SSRF & Tenant Isolation',
      description:
        'DNS socket pinning, RFC1918 private IP blocking, scoped tenant rate limiting, and authenticated API key governance.',
      visual: 'security',
    },
  ],
};

export const benchmarkStats = [
  { label: 'GHOST Cache Hit Latency', value: '< 2 ms' },
  { label: 'Headless Browser Avoidance', value: '85.0%' },
  { label: 'Extraction Quality Score', value: '98.4%' },
  { label: 'Average Retrieval Speedup', value: '14.2x' },
];

export const testimonialsData: {
  eyebrow: string;
  title: string;
  items: TestimonialItem[];
} = {
  eyebrow: 'Proven in Production',
  title: 'Trusted by Engineering Teams Building Next-Gen Agents',
  items: [
    {
      quote:
        'OriginZero dropped our browser compute cluster from 64 instances to 8. The GHOST cache and LITE tier handle 85% of our document ingestion pipelines without spinning up Chromium.',
      name: 'Dr. Elena Rostova',
      role: 'Head of AI Infrastructure',
      company: 'Aether Insights',
    },
    {
      quote:
        'The offline Python rescue adapter recovered thousands of news articles that traditional scrapers choked on. Exceptional reliability.',
      name: 'Marcus Vance',
      role: 'Principal Engineer',
      company: 'DataStream Core',
    },
    {
      quote:
        'Strict tenant isolation and DNS-pinned SSRF protection gave our security team complete confidence to deploy autonomous agents in production.',
      name: 'Sarah Chen',
      role: 'VP of Platform Engineering',
      company: 'OmniIntelligence',
    },
  ],
};

export const faqData: {
  eyebrow: string;
  title: string;
  description: string;
  items: FaqItem[];
} = {
  eyebrow: 'Frequently Asked Questions',
  title: 'Everything You Need to Know About OriginZero',
  description:
    'Answers to common questions about tier dispatch, latency guarantees, caching, and Python engine isolation.',
  items: [
    {
      question: 'How does OriginZero decide which retrieval layer to execute?',
      answer:
        'The Source Intelligence Registry (SIR) evaluates historical origin telemetry. Requests start at GHOST (cache/304). On a miss, LITE probes static HTTP and feeds. If quality is insufficient, EDGE applies readability and offline rescue. Only complex hydrated applications escalate to LIVE Chromium.',
    },
    {
      question: 'Is the Python extraction service permitted to make network calls?',
      answer:
        'No. The Python rescue service operates in pure offline HTML mode with outbound network calls disabled. All network fetching is handled securely by Node.js with DNS socket pinning and SSRF validation.',
    },
    {
      question: 'What is GHOST and how does conditional revalidation work?',
      answer:
        'GHOST stores cached responses with content hashes and upstream ETags. When an origin supports conditional validation, GHOST issues lightweight If-None-Match headers. A 304 response incurs zero egress and returns in 1 ms.',
    },
    {
      question: 'How does OriginZero prevent SSRF and internal network probing?',
      answer:
        'All outbound URLs are validated against RFC1918 private IP ranges, loopbacks, link-local addresses, and cloud metadata endpoints. DNS lookups are pinned to the validated IP before TCP connection.',
    },
  ],
};

export const ctaData = {
  title: 'Give Your AI Agents Fast, Autonomous Web Access',
  description:
    'Start building with OriginZero today. Access our multi-tier retrieval engine, developer console, and real-time observability.',
};
