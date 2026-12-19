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

export interface FaqItem {
  question: string;
  answer: string;
}

export const heroData = {
  eyebrow: 'Adaptive Retrieval Infrastructure',
  title: 'Web Access Infrastructure for AI Agents',
  description:
    'Give your AI agents the power to access the web through one API and MCP server. Adaptive retrieval across GHOST caching, LITE HTTP, EDGE extraction, Feed-of-Feeds, and optional LIVE Chromium sandboxes.',
  highlights: [
    'Conditional ETag / 304 GHOST caching',
    'Direct HTTP, RSS, Atom & sitemap feeds',
    'SSRF socket pinning & RFC1918 blocking',
    'Streamable HTTP MCP server with 6 tools',
  ],
};

export const ecosystemTitle = 'Built on Open Protocols & Proven Extractors';

export const ecosystemStack = [
  'MCP 2024-11-05',
  'OpenAPI 3.1',
  'Playwright',
  'Trafilatura',
  'Scrapling',
  'RSS / Atom',
  'JSON-LD',
  'TypeScript',
];

export const featuresData: {
  eyebrow: string;
  title: string;
  description: string;
  items: FeatureItem[];
} = {
  eyebrow: 'Architectural Capabilities',
  title: 'Why send every URL straight to a headless browser?',
  description:
    'Brute-force browser fleets waste compute on pages that can be served from cache, parsed from XML feeds, or extracted cleanly over direct HTTP. OriginZero routes each request through the lightest capable layer.',
  items: [
    {
      icon: Layers,
      title: 'Adaptive Multi-Layer Dispatch',
      description:
        'Requests evaluate GHOST cache, LITE HTTP and syndication feeds, EDGE quality checks, and optional LIVE Chromium rendering according to your chosen routing policy.',
      visual: 'routing',
    },
    {
      icon: Database,
      title: 'GHOST Conditional Caching',
      description:
        'Revalidates cached representations using upstream ETag and If-None-Match headers to reuse verified Markdown on HTTP 304 responses. Backed by memory LRU by default or optional Valkey/Redis.',
      visual: 'cache',
    },
    {
      icon: Cpu,
      title: 'Isolated Offline Rescue Engine',
      description:
        'When initial HTML readability falls short, bounded offline extraction adapters (Trafilatura and Scrapling) inspect raw HTML in memory with outbound network calls disabled.',
      visual: 'python',
    },
    {
      icon: Globe,
      title: 'Optional LIVE Chromium Sandbox',
      description:
        'When enabled on hosts with sufficient RAM and browser binaries, isolated Playwright contexts render client-side SPAs while blocking trackers, images, and media.',
      visual: 'browser',
    },
    {
      icon: ShieldCheck,
      title: 'SSRF Guards & Tenant Isolation',
      description:
        'Validates URLs against private RFC1918 ranges, loopbacks, link-local, and cloud metadata IPs with DNS socket pinning and HMAC-SHA256 hashed API keys.',
      visual: 'security',
    },
  ],
};

export const architectureSpecs = [
  { label: 'Retrieval Layers', value: 'GHOST · LITE · EDGE · LIVE' },
  { label: 'MCP Protocol', value: '2024-11-05 (6 Tools)' },
  { label: 'REST Specification', value: 'OpenAPI 3.1.0' },
  { label: 'Benchmark Dataset', value: 'v2.4-verified-100' },
];

export const capabilityStatus = {
  eyebrow: 'Transparency & Verification',
  title: 'Built capabilities, clear operational boundaries.',
  description:
    'We publish machine-readable discovery documents that distinguish implemented functionality from optional deployments and planned work—without fabricated benchmarks or endorsements.',
  implemented: [
    'Four-layer retrieval pipeline (GHOST, LITE, EDGE, optional LIVE fallback)',
    'REST API with OpenAPI 3.1 spec at /openapi.json and health probe at /api/health',
    'Streamable HTTP MCP server at /mcp with 6 schema-validated tools and header-only auth',
    'SSRF socket pinning, private IP/metadata blocking, and HMAC-SHA256 API key storage',
    'Dual database adapter (SQLite default for single-node; PostgreSQL supported via env)',
    'Public AI Discovery Layer (/llms.txt, /llms-full.txt, /agents.json, /sitemap.xml, /robots.txt)',
  ],
  boundaries: [
    'Source Intelligence Registry (SIR) currently operates in shadow observation mode',
    'LIVE Chromium rendering requires sufficient host RAM and installed Playwright binaries',
    'Single-node SQLite + memory LRU is not horizontally scalable; multi-node requires Postgres + Valkey',
    'Access-restricted, paywalled, or CAPTCHA-challenged sites intentionally report access_restricted',
    'Optional /api/research endpoint returns 503 unless explicitly enabled with a GEMINI_API_KEY',
    'Transactional verification email requires Resend credentials to be configured on the server',
  ],
};

export const faqData: {
  eyebrow: string;
  title: string;
  description: string;
  items: FaqItem[];
} = {
  eyebrow: 'Frequently Asked Questions',
  title: 'Technical details about routing, security, and deployment.',
  description:
    'Straightforward answers about how OriginZero retrieves pages, isolates extractors, and reports limitations.',
  items: [
    {
      question: 'How does OriginZero decide which retrieval layer to execute?',
      answer:
        'Requests start at GHOST (cache and conditional 304 revalidation). On a miss, LITE fetches direct HTTP or detects native RSS/Atom/XML feeds. EDGE evaluates content density and applies offline extraction rescue when needed. Only unhydrated client-side apps escalate to LIVE Chromium—if LIVE is enabled on the host.',
    },
    {
      question: 'Does the Python extraction rescue engine make outbound network requests?',
      answer:
        'No. Offline extraction adapters operate strictly on HTML already fetched by Node.js. All outbound network requests pass through Node.js SSRF validation and DNS socket pinning.',
    },
    {
      question: 'How do AI agents authenticate with the MCP server?',
      answer:
        'The Streamable HTTP server at /mcp accepts credentials strictly in HTTP headers (Authorization: Bearer or X-API-Key). Query-string API keys are rejected to prevent accidental credential leakage in logs.',
    },
    {
      question: 'Does OriginZero bypass paywalls or CAPTCHA challenges?',
      answer:
        'No. OriginZero respects access boundaries and reports restricted or challenged targets cleanly with access_restricted metadata rather than attempting to circumvent authentication walls or CAPTCHAs.',
    },
  ],
};

export const ctaData = {
  title: 'Start building with OriginZero',
  description:
    'Request pilot access to the multi-layer retrieval API, built-in operator console, and Streamable HTTP MCP server.',
};
