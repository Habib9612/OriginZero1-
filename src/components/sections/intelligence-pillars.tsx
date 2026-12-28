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
    <section className="border-t border-[#101116]/10 bg-white py-14 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[720px]">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4A54B8]">
            Four Intelligence Engines
          </p>
          <h2 className="mt-3 text-[clamp(1.65rem,3.6vw,2.85rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            From external web signals to verified knowledge and fine-tuning.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            OriginZero is the unified infrastructure platform that retrieves, governs, verifies, and evaluates knowledge for autonomous agents and production enterprise AI.
          </p>
        </div>

        <div className="mt-10 grid gap-5 sm:mt-14 sm:gap-6 md:grid-cols-2 lg:gap-8">
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            const isBeta = pillar.id === 'global-intelligence';
            return (
              <div
                key={pillar.id}
                className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#101116]/10 bg-[#FAFAFA] p-5 transition-all duration-200 hover:border-[#101116]/25 hover:bg-white hover:shadow-[0_18px_40px_-28px_rgba(16,17,22,0.22)] sm:p-7"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#101116] text-white">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`font-mono text-[11px] font-medium ${isBeta ? 'text-[#01654C]' : 'text-[#4A54B8]'}`}
                      >
                        {pillar.badge}
                      </span>
                      <span className="font-mono text-[11px] text-[#56585D]/70 tabular-nums">
                        {pillar.index}
                      </span>
                    </div>
                  </div>

                  <h3 className="mt-5 text-[20px] font-semibold leading-snug text-[#101116] sm:mt-6 sm:text-[21px]">
                    {pillar.title}
                  </h3>
                  <p className="mt-2.5 text-[14.5px] leading-[1.6] text-[#56585D] break-words sm:text-[15px]">
                    {pillar.summary}
                  </p>

                  <div className="mt-5 border-t border-[#101116]/8 pt-5 sm:mt-6">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#101116]">
                      Key Capabilities
                    </p>
                    <ul className="mt-3 space-y-2 text-[13.5px] leading-[1.55] text-[#56585D] sm:text-[14px]">
                      {pillar.highlights.map((item) => (
                        <li key={item} className="flex min-w-0 items-start gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`mt-2 size-1 shrink-0 rounded-full ${isBeta ? 'bg-[#01654C]' : 'bg-[#4A54B8]'}`}
                          />
                          <span className="min-w-0 break-words">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="mt-6 border-t border-[#101116]/8 pt-4 sm:mt-8 sm:pt-5">
                  <a
                    href={pillar.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(pillar.href);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-2 text-[13.5px] font-semibold text-[#101116] transition-colors group-hover:text-[#4A54B8] sm:min-h-0 sm:text-[14px]"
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
