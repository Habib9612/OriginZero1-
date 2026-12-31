import { ArrowRight, Globe, History, Cpu, Network } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function IntelligencePillars() {
  const { navigate } = useCustomerAuth();

  const PILLARS = [
    {
      id: 'web-intelligence',
      index: '01',
      title: 'Web Retrieval for AI Agents',
      badge: 'For AI Agents',
      icon: Globe,
      href: '/product/web-intelligence',
      summary:
        'Give your agent a URL, get back clean data. OriginZero reads any page at the lowest cost — cache first, browser last — and plugs into Claude, Cursor, and any MCP-compatible agent in one config block.',
      highlights: [
        'Works with Claude Desktop, Cursor & LangChain via MCP — one config block',
        'Reads any page: articles, docs, feeds, JavaScript apps',
        'Pays for a real browser only when the page needs it',
        'Every request shows its cost and the path it took',
        'Blocks private/internal addresses — safe for enterprise use',
      ],
      cta: 'Explore Web Retrieval',
    },
    {
      id: 'model-intelligence',
      index: '02',
      title: 'Model Studio for AI Training',
      badge: 'For AI Teams',
      icon: Cpu,
      href: '/product/model-intelligence',
      summary:
        "Turn your company's documents and web data into governed datasets and fine-tuned models. Connect your sources, review generated training data, export it, and fine-tune — all in one place.",
      highlights: [
        'Connect Notion, Slack, Drive, Postgres & GitHub in minutes',
        'Every file stored with tamper-proof hashing',
        'Generate training datasets and approve them before export',
        'Fine-tune OpenAI-compatible models from your own data',
        'Evaluate models and catch quality regressions automatically',
      ],
      cta: 'Explore Model Studio',
    },
    {
      id: 'temporal-intelligence',
      index: '03',
      title: 'Change Tracking',
      badge: 'Included',
      icon: History,
      href: '/product/temporal-intelligence',
      summary:
        'Know when a source changes. OriginZero watches pages and documents over time, keeps verifiable snapshots, and shows you exactly what changed.',
      highlights: [
        'Automatic monitoring of pages and documents',
        'See exactly what changed, down to the word',
        'Get notified when a source is updated',
        'Prove what a page said at any point in time',
      ],
      cta: 'Explore Change Tracking',
    },
    {
      id: 'global-intelligence',
      index: '04',
      title: 'Knowledge Graph (Beta)',
      badge: 'Beta — opt in',
      icon: Network,
      href: '/studio/gie-ontology',
      summary:
        'Turn extracted content into a verified knowledge graph: entities, claims, and contradictions — with evidence for every fact.',
      highlights: [
        'Resolves the same entity across languages and sources',
        'Every claim links back to its source evidence',
        'Detects contradictions between sources automatically',
        "Off by default — enable it when you're ready",
      ],
      cta: 'Open Knowledge Graph',
    },
  ];

  return (
    <section className="border-t border-[#101116]/10 bg-white py-14 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[720px]">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4A54B8]">
            One Platform
          </p>
          <h2 className="mt-3 text-[clamp(1.65rem,3.6vw,2.85rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Two products. One platform.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            Whether you&apos;re giving an agent live web access or building training data for your
            own models, it runs on the same engine.
          </p>
        </div>

        <div className="mt-10 grid gap-5 sm:mt-14 sm:gap-6 md:grid-cols-2 lg:gap-8">
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            const isBeta = pillar.id === 'global-intelligence';
            return (
              <div
                key={pillar.id}
                className="group flex min-w-0 flex-col justify-between rounded-none border border-[#101116]/10 bg-[#FAFAFA] p-5 transition-all duration-200 hover:border-[#101116]/25 hover:bg-white hover:shadow-[0_18px_40px_-28px_rgba(16,17,22,0.22)] sm:p-7"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-none bg-[#101116] text-white">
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
