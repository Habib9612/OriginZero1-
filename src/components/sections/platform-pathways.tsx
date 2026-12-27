import { ArrowRight, BookOpen, Bot, Code, Cpu, CreditCard, History } from 'lucide-react';
import { Eyebrow } from '@/src/components/shared/section-heading';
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
    <section className="border-y border-border bg-white py-20 sm:py-24 text-foreground">
      <div className="container-page">
        <div className="mx-auto max-w-2xl text-center">
          <Eyebrow>Platform Architecture</Eyebrow>
          <h2 className="mt-3 font-heading text-3xl font-semibold tracking-[-0.035em] text-foreground [text-wrap:balance] sm:text-4xl">
            One platform. Web, models, and temporal truth.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Explore dedicated technical references for Model Intelligence, Temporal Intelligence, our REST retrieval API, Streamable HTTP MCP server, pricing, and integration guides.
          </p>
        </div>

        <div className="mt-12 grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-white shadow-subtle sm:grid-cols-2 lg:grid-cols-3">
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
                className="group relative flex h-full flex-col justify-between p-6 sm:p-7 transition-colors duration-150 hover:bg-[#F8FAFC] after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-[2px] after:bg-brand-accent after:opacity-0 after:transition-opacity hover:after:opacity-100"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <Icon className="size-4.5 text-brand-accent" aria-hidden="true" />
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-muted-foreground">
                      {item.index}
                    </span>
                  </div>
                  <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                    {item.eyebrow}
                  </p>
                  <h3 className="mt-1 font-display text-lg font-semibold text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </div>

                <div className="mt-6 inline-flex items-center gap-1.5 font-mono text-xs font-medium text-brand-accent group-hover:text-foreground transition-colors">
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
