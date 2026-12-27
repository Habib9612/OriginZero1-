import { ArrowRight, Globe, History, Cpu, Network } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function IntelligencePillars() {
  const { navigate } = useCustomerAuth();

  const PILLARS = [
    {
      id: 'model-intelligence',
      index: '01',
      title: 'AI Model Intelligence',
      badge: 'Core Engine',
      icon: Cpu,
      href: '/product/model-intelligence',
      summary:
        'Transform private enterprise knowledge into governed, reliable AI models. Connect 8+ data sources, enforce strict access policies, run hybrid retrieval, and benchmark accuracy.',
      highlights: [
        'Universal connectors for Notion, Slack, Drive, Postgres & GitHub',
        'Immutable Raw Vault with SHA-256 hashing & OCR extraction',
        'Governed Knowledge Spaces with RBAC & PII auto-redaction',
        'Hybrid retrieval (BM25 + Semantic Embeddings + RRF)',
        'BYOM Gateway & Grounded Workspace with evidence lineage',
        'Synthetic Q&A dataset generation & Continuous ModelOps',
      ],
      cta: 'Explore Model Intelligence',
    },
    {
      id: 'web-intelligence',
      index: '02',
      title: 'Web Intelligence',
      badge: 'High-Speed Web',
      icon: Globe,
      href: '/product/web-intelligence',
      summary:
        'Sub-millisecond web extraction across GHOST cache, direct HTTP with Readability, offline Python rescue adapters, and isolated Chromium browser sandboxes.',
      highlights: [
        'Multi-layer routing (GHOST, LITE, EDGE, LIVE, Feeds)',
        'Zero-overhead conditional ETag revalidation (304 hits)',
        'Socket-level SSRF defense with pinned public IPs',
        'Streamable HTTP MCP server for Claude and Cursor',
        'Trafilatura & Scrapling offline in-memory rescue',
      ],
      cta: 'Explore Web Intelligence',
    },
    {
      id: 'temporal-intelligence',
      index: '03',
      title: 'Temporal Intelligence',
      badge: 'Time-Travel & Diffs',
      icon: History,
      href: '/product/temporal-intelligence',
      summary:
        'Audit how knowledge and web sources evolve over time. Automatically track content drift, capture verifiable historical snapshots, and inspect semantic diffs.',
      highlights: [
        'Continuous scheduled background diff monitors',
        'Visual character and token-level change diffs',
        'Semantic drift scoring and staleness warnings',
        'Temporal evidence auditing for high-stakes decisions',
        'Proactive webhook notifications upon document revision',
      ],
      cta: 'Explore Temporal Intelligence',
    },
    {
      id: 'global-intelligence',
      index: '04',
      title: 'Global Intelligence Engine',
      badge: 'Opt-in Beta',
      icon: Network,
      href: '/console/gie-ontology',
      summary:
        'Feature-flagged knowledge layer (ORIGINZERO_GIE_ENABLED) that turns extracted evidence into versioned ontologies, resolved entities, bitemporal graphs, and verified claims.',
      highlights: [
        'L1 / L2 / L3 ontologies with versioning, validation & rollback',
        'Multilingual entity resolution (en/ar/fr/ko) with review queue',
        'Evidence-backed bitemporal knowledge graph & bounded traversal',
        'Claim verification, contradiction detection & deterministic reasoning',
        'Off by default — opt in via ORIGINZERO_GIE_ENABLED=true',
      ],
      cta: 'Open Global Intelligence',
    },
  ];

  return (
    <section className="border-t border-[#101116]/10 bg-white py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-[720px]">
          <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-blue-600">
            Four Intelligence Engines
          </p>
          <h2 className="mt-3 text-[clamp(2rem,3.8vw,3rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            From external web signals to verified knowledge and fine-tuning.
          </h2>
          <p className="mt-4 text-[1.125rem] leading-[1.6] text-[#56585D]">
            OriginZero is the unified infrastructure platform that retrieves, governs, verifies, and evaluates knowledge for autonomous agents and production enterprise AI.
          </p>
        </div>

        <div className="mt-14 grid gap-8 md:grid-cols-2">
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div
                key={pillar.id}
                className="group flex flex-col justify-between rounded-2xl border border-[#101116]/10 bg-[#FAFAFA] p-7 transition-all duration-200 hover:border-[#101116]/30 hover:bg-white hover:shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-[#101116] text-white">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-blue-600 font-medium">{pillar.badge}</span>
                      <span className="font-mono text-xs text-[#56585D]/60 tabular-nums">{pillar.index}</span>
                    </div>
                  </div>

                  <h3 className="mt-6 text-xl font-semibold text-[#101116]">
                    {pillar.title}
                  </h3>
                  <p className="mt-2.5 text-[14px] leading-relaxed text-[#56585D]">
                    {pillar.summary}
                  </p>

                  <div className="mt-6 border-t border-[#101116]/8 pt-5">
                    <p className="text-xs font-semibold text-[#101116] uppercase tracking-wider">
                      Key Capabilities
                    </p>
                    <ul className="mt-3 space-y-2 text-xs text-[#56585D]">
                      {pillar.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <span className="text-blue-600 font-bold">·</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="mt-8 border-t border-[#101116]/8 pt-5">
                  <a
                    href={pillar.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(pillar.href);
                    }}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#101116] transition-colors group-hover:text-blue-600"
                  >
                    <span>{pillar.cta}</span>
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
