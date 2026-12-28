import { ArrowRight, BookOpen, Bot, Code, Cpu, CreditCard, History } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

const PATHWAYS = [
  {
    index: '01',
    href: '/product/model-intelligence',
    eyebrow: 'Governed AI Data Pipeline',
    title: 'Model Intelligence',
    description:
      'Universal connectors, immutable Raw Vault storage, Knowledge Spaces with RBAC, hybrid retrieval, BYOM gateway, and ModelOps.',
    icon: Cpu,
    cta: 'Explore Model Intelligence',
  },
  {
    index: '02',
    href: '/product/temporal-intelligence',
    eyebrow: 'Snapshots & Drift Tracking',
    title: 'Temporal Intelligence',
    description:
      'Scheduled URL monitors, verifiable historical snapshots, character and token-level diffs, and staleness tracking.',
    icon: History,
    cta: 'Explore Temporal Intelligence',
  },
  {
    index: '03',
    href: '/api',
    eyebrow: 'Unified Retrieval API',
    title: 'API',
    description:
      'One API across edge cache, direct HTTP, and browser sandboxes with intelligent 4-tier routing and compute savings.',
    icon: Code,
    cta: 'Explore API',
  },
  {
    index: '04',
    href: '/mcp',
    eyebrow: 'Model Context Protocol',
    title: 'MCP',
    description:
      'Streamable HTTP server exposing 6 standardized tools for Claude Desktop, Cursor, and autonomous agent runtimes.',
    icon: Bot,
    cta: 'Explore MCP',
  },
  {
    index: '05',
    href: '/pricing',
    eyebrow: 'Usage-Based Tiers',
    title: 'Pricing',
    description:
      'Pay only for the execution layer each page requires—from sub-millisecond GHOST cache lookups to LIVE browser contexts.',
    icon: CreditCard,
    cta: 'View Pricing',
  },
  {
    index: '06',
    href: '/docs',
    eyebrow: 'Guides & Implementation',
    title: 'Docs',
    description:
      'Quickstarts, API key authentication, retrieval layer reference, MCP client config, and PostgreSQL / pgvector setup.',
    icon: BookOpen,
    cta: 'Read Docs',
  },
] as const;

export function PlatformPathways() {
  const { navigate } = useCustomerAuth();

  return (
    <section className="border-t border-[#101116]/10 bg-white py-14 sm:py-20 lg:py-24 text-[#101116]">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[680px]">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4A54B8]">
            Platform Architecture
          </p>
          <h2 className="mt-3 text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            One platform. Web, models, and temporal truth.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            Explore dedicated technical references for Model Intelligence, Temporal Intelligence, our REST retrieval API, Streamable HTTP MCP server, pricing, and integration guides.
          </p>
        </div>

        <div className="mt-10 grid gap-px overflow-hidden rounded-[16px] border border-[#101116]/10 bg-[#101116]/10 sm:mt-14 sm:grid-cols-2 lg:grid-cols-3">
          {PATHWAYS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.href);
                }}
                className="group relative flex h-full min-w-0 flex-col justify-between bg-white p-5 transition-colors duration-150 hover:bg-[#F6F4FB]/70 sm:p-7"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <Icon className="size-4.5 text-[#4A54B8]" aria-hidden="true" />
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[#56585D]/70">
                      {item.index}
                    </span>
                  </div>
                  <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.1em] text-[#56585D]">
                    {item.eyebrow}
                  </p>
                  <h3 className="mt-1.5 text-[19px] font-semibold text-[#101116] sm:text-[20px]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-[14px] leading-[1.6] text-[#56585D]">
                    {item.description}
                  </p>
                </div>

                <div className="mt-6 inline-flex min-h-[36px] items-center gap-1.5 text-[13.5px] font-semibold text-[#4A54B8] transition-colors group-hover:text-[#101116] sm:min-h-0">
                  <span>{item.cta}</span>
                  <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </div>
              </a>
            );
          })}
        </div>
      </div>
    </section>
  );
}
