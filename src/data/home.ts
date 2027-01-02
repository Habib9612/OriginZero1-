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
  eyebrow: 'Web & Model Intelligence Infrastructure',
  title: 'Web Retrieval and Governed Data Infrastructure for AI',
  description:
    'One platform for both AI agents and production models. Run adaptive web retrieval across GHOST cache, LITE HTTP, EDGE extraction, feeds, and optional LIVE Chromium alongside governed Model Intelligence connectors, Raw Vault storage, hybrid retrieval, evaluation, and ModelOps.',
  highlights: [
    'Multi-layer web retrieval & MCP server',
    'Universal connectors, tamper-proof file storage & Knowledge Spaces',
    'Keyword + semantic search & connect your own models',
    'Change tracking & opt-in Knowledge Graph (Beta)',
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
      title: 'Private-Address Blocking & Isolation',
      description:
        'Blocks private networks, local machines, and cloud metadata addresses with DNS pinning and hashed API keys.',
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
    'Four-layer web retrieval pipeline (GHOST, LITE, EDGE, optional LIVE fallback) with OpenAPI 3.1 spec at /openapi.json',
    'MCP server at /mcp with 6 schema-validated tools and header-only auth',
    'Model Studio pipeline: tamper-proof file storage (SHA-256 versioning), document extraction, chunking, and batch embeddings',
    'Hybrid search (SQLite FTS5 / Postgres tsvector + semantic vectors + structured filters + source citations)',
    'Universal connectors, governed Knowledge Spaces (access controls & PII redaction), connect your own models, Training Studio, Evaluations & Monitoring',
    'Change tracking snapshots, word-level diffs, and scheduled background monitors',
    'Private-address blocking, metadata IP protection, hashed API keys, and dual SQLite / PostgreSQL adapter',
    'Public AI Discovery Layer (/llms.txt, /llms-full.txt, /agents.json, /sitemap.xml, /robots.txt)',
  ],
  boundaries: [
    'Global Intelligence Engine (GIE-02–07: ontologies, entity resolution, graph, verification, alignment/promotion, and signal acquisition) is fully implemented and off by default; set ORIGINZERO_GIE_ENABLED=true',
    'Optional GIE LLM-assisted signal extraction is off by default; set ORIGINZERO_GIE_LLM_EXTRACTION=true to enable',
    'Async ingestion queue (BullMQ) requires ORIGINZERO_ASYNC_INGEST=true and VALKEY_URL; otherwise uploads run synchronously',
    'PostgreSQL pgvector backend is opt-in (ORIGINZERO_VECTOR_STORE=pgvector) and falls back to the legacy store with a warning if unavailable',
    'Source Intelligence Registry (SIR) currently operates in shadow observation mode',
    'LIVE Chromium rendering requires sufficient host RAM and installed Playwright binaries',
    'Single-node SQLite + memory LRU is not horizontally scalable; multi-node requires Postgres + Valkey',
    'Optional /api/research endpoint returns 503 unless explicitly enabled with a GEMINI_API_KEY',
    'Transactional verification email requires Resend credentials; Stripe keys unset runs billing in sandbox ledger mode',
    'Access-restricted, paywalled, or CAPTCHA-challenged sites intentionally report access_restricted',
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
        'Requests start at GHOST (cache). On a miss, LITE fetches direct HTTP or detects RSS/Atom/XML feeds. EDGE scores content quality and runs a backup extraction pass when needed. Only empty JavaScript app shells escalate to a real browser (headless Chromium) when enabled.',
    },
    {
      question: 'Does the Python extraction rescue engine make outbound network requests?',
      answer:
        'No. Backup extraction adapters run strictly in memory on HTML already fetched by Node.js. All outbound traffic stays inside Node.js private-address blocking and DNS pinning.',
    },
    {
      question: 'How do AI agents authenticate with the MCP server?',
      answer:
        'The MCP server at /mcp accepts credentials strictly in HTTP headers (Authorization: Bearer or X-API-Key). Query-string API keys are rejected to prevent accidental credential leakage in logs.',
    },
    {
      question: 'Does OriginZero bypass paywalls or CAPTCHA challenges?',
      answer:
        'No. OriginZero respects access boundaries and reports restricted or challenged targets cleanly with access_restricted metadata rather than attempting to circumvent authentication walls or CAPTCHAs.',
    },
    {
      question: 'How are Knowledge Spaces isolated and governed with RBAC?',
      answer:
        'Documents are partitioned into Knowledge Spaces private to your workspace, with explicit role-based access rules evaluated on every query. Optional PII redaction and training-consent policies control what content can be retrieved or exported for fine-tuning.',
    },
    {
      question: 'Which embedding providers are supported and how are token quotas enforced?',
      answer:
        'OriginZero supports OpenAI-compatible and local HTTP embedding endpoints via ORIGINZERO_EMBEDDING_PROVIDER with batching, retry/backoff, and content-hash reuse. Monthly per-tenant token limits (ORIGINZERO_EMBEDDING_MONTHLY_TOKEN_LIMIT) stop overages automatically; when unconfigured, retrieval transparently runs in keyword + structured mode.',
    },
    {
      question: 'How are Bring-Your-Own-Model (BYOM) API keys stored?',
      answer:
        'Customer model provider keys are encrypted at rest with AES-256-GCM using ORIGINZERO_MODEL_ENCRYPTION_KEY. If the encryption key is unset, credential storage fails closed rather than falling back to plaintext.',
    },
    {
      question: 'How does billing work when Stripe credentials are not configured?',
      answer:
        'When STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET is unset, OriginZero operates in sandbox ledger mode—usage metering, quotas, and invoice records remain inspectable locally without making external payment calls.',
    },
    {
      question: 'What is the Knowledge Graph (Beta) feature flag?',
      answer:
        'The Knowledge Graph modules (ontologies, multilingual entity resolution, knowledge graph that tracks when facts were true, and claim verification) are off by default. Set ORIGINZERO_GIE_ENABLED=true to enable them; otherwise endpoints return 503 with GIE_DISABLED.',
    },
  ],
};

export const ctaData = {
  title: 'Start building with OriginZero',
  description:
    'Start using the web retrieval API, Model Studio pipeline, dashboards, and MCP server.',
};
