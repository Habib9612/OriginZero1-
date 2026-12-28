import { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  Compass,
  LayoutDashboard,
  Play,
} from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

type ShowcaseTab = 'overview' | 'playground' | 'requests' | 'intelligence' | 'mcp';

const TABS: Array<{
  id: ShowcaseTab;
  label: string;
  route: string;
  icon: typeof LayoutDashboard;
  description: string;
}> = [
  {
    id: 'overview',
    label: 'Overview',
    route: '/console/overview',
    icon: LayoutDashboard,
    description: 'Project-scoped routing mix, layer distribution charts, and recent request activity.',
  },
  {
    id: 'playground',
    label: 'Playground',
    route: '/console/playground',
    icon: Play,
    description: 'Execute retrievals against any public URL using real routing policies and copyable SDK snippets.',
  },
  {
    id: 'requests',
    label: 'Requests',
    route: '/console/requests',
    icon: Activity,
    description: 'Filterable retrieval history table with complete step-by-step execution traces.',
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    route: '/console/intelligence',
    icon: Compass,
    description: 'Source Intelligence Registry domain profiles, feed discovery evidence, and shadow telemetry.',
  },
  {
    id: 'mcp',
    label: 'MCP & Discovery',
    route: '/console/mcp',
    icon: Bot,
    description: 'Six Streamable HTTP MCP tools, header-only auth setup, and live AI Discovery audits.',
  },
];

export function ConsoleShowcase() {
  const [activeTab, setActiveTab] = useState<ShowcaseTab>('playground');
  const { navigate } = useCustomerAuth();
  const current = TABS.find((t) => t.id === activeTab) ?? TABS[0];

  return (
    <section id="console-preview" className="scroll-mt-20 border-t border-[#101116]/10 bg-[#FAFAFA] py-14 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-end lg:gap-6">
          <div className="max-w-[640px]">
            <h2 className="text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
              One workspace to inspect every retrieval.
            </h2>
            <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
              OriginZero ships with a built-in operator console for testing URLs, issuing API keys, inspecting traces, and auditing AI discovery endpoints.
            </p>
          </div>
          <a
            href="/console"
            onClick={(e) => {
              e.preventDefault();
              navigate('/console');
            }}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-[#101116]/30 bg-white px-5 text-[13.5px] font-medium text-[#101116] transition-colors hover:border-[#101116] sm:w-auto sm:text-[13px]"
          >
            <span>Open console</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </a>
        </div>

        {/* Clean workspace window */}
        <div className="mt-10 overflow-hidden rounded-[16px] border border-[#D2C8DF] bg-white shadow-[0_30px_80px_-48px_rgba(0,0,0,0.38)] sm:mt-12">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[#101116]/10 bg-[#F3EFF8] px-4 py-2.5 font-mono text-[11px] text-[#6D637A]">
            <span className="min-w-0 break-words">OriginZero Console — {current.route}</span>
            <span className="shrink-0 hidden sm:inline">Interface preview · Sign in for live data</span>
          </div>

          <div className="grid lg:grid-cols-[220px_1fr]">
            <aside className="min-w-0 border-b border-[#101116]/10 bg-[#FAFAFA] p-3 lg:border-r lg:border-b-0">
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none lg:flex-col lg:gap-1 lg:overflow-visible">
                {TABS.map((item) => {
                  const Icon = item.icon;
                  const active = item.id === activeTab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveTab(item.id)}
                      className={cn(
                        'flex min-h-[42px] items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer lg:min-h-[38px] lg:w-full',
                        active
                          ? 'bg-[#101116] text-white font-medium'
                          : 'text-[#56585D] hover:bg-[#F1F3F7] hover:text-[#101116]'
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            <div className="min-w-0 p-5 sm:min-h-[340px] sm:p-8">
              <h3 className="text-[19px] font-semibold text-[#101116] sm:text-[20px]">
                {current.label}
              </h3>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[#56585D]">
                {current.description}
              </p>

              <div className="mt-6 sm:mt-7">
                {activeTab === 'overview' && (
                  <div className="grid gap-5 sm:grid-cols-2 sm:gap-6">
                    {[
                      ['Retrieval layers', 'GHOST · LITE · EDGE · LIVE'],
                      ['Routing policies', 'balanced, lowest_cost, lowest_latency, max_freshness'],
                      ['Persistence', 'SQLite default / PostgreSQL via env'],
                      ['Cache backend', 'Memory LRU default / Valkey optional'],
                    ].map(([k, v]) => (
                      <div key={k} className="min-w-0 border-t border-[#101116]/12 pt-4">
                        <p className="text-[12px] text-[#56585D]">{k}</p>
                        <p className="mt-1 text-[15px] font-medium text-[#101116] break-words sm:text-[16px]">
                          {v}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {activeTab === 'playground' && (
                  <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
                    <div className="min-w-0 space-y-4">
                      <div>
                        <p className="text-[12px] text-[#56585D]">Target URL</p>
                        <div className="mt-1.5 truncate rounded-lg border border-[#101116]/12 bg-[#FAFAFA] px-3.5 py-2.5 font-mono text-[12px] text-[#101116]">
                          https://example.com
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 min-[400px]:gap-2.5">
                        {['balanced', 'lowest_cost', 'lowest_latency', 'max_freshness'].map((pol, idx) => (
                          <div
                            key={pol}
                            className={cn(
                              'truncate rounded-lg border px-3 py-2 font-mono text-[11px]',
                              idx === 0
                                ? 'border-[#101116] bg-[#101116] text-white'
                                : 'border-[#101116]/12 text-[#56585D]'
                            )}
                          >
                            {pol}
                          </div>
                        ))}
                      </div>
                    </div>
                    <pre className="min-w-0 max-w-full overflow-x-auto rounded-xl bg-[#161618] p-4 font-mono text-[11.5px] leading-[1.65] text-[#F2F2F4] sm:p-5 sm:text-[12px]">
{`POST /api/retrieve
Authorization: Bearer oz_live_<key>

{
  "url": "https://example.com",
  "policy": "balanced",
  "allowBrowser": true
}`}
                    </pre>
                  </div>
                )}

                {activeTab === 'requests' && (
                  <div className="min-w-0">
                    <div className="-mx-2 overflow-x-auto px-2">
                      <table className="w-full min-w-[460px] text-left text-[13px]">
                        <thead className="border-b border-[#101116]/15 text-[12px] text-[#56585D]">
                          <tr>
                            <th className="py-2.5 pr-4 font-medium">Hostname</th>
                            <th className="py-2.5 pr-4 font-medium">Layer</th>
                            <th className="py-2.5 pr-4 font-medium">Cache</th>
                            <th className="py-2.5 font-medium">Output</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#101116]/10 font-mono text-[12px]">
                          {[
                            ['docs.example.org', 'GHOST', '304 / HIT', 'Markdown + trace'],
                            ['news.ycombinator.com/rss', 'LITE_FEED', 'MISS', 'Parsed XML items'],
                            ['journal.example.org', 'EDGE', 'MISS', 'Offline rescue'],
                            ['app.example.org', 'LIVE', 'MISS', 'Hydrated DOM'],
                          ].map((row) => (
                            <tr key={row[0]}>
                              <td className="py-3 pr-4 text-[#101116] whitespace-nowrap">{row[0]}</td>
                              <td className="py-3 pr-4 font-medium text-[#01654C] whitespace-nowrap">{row[1]}</td>
                              <td className="py-3 pr-4 text-[#56585D] whitespace-nowrap">{row[2]}</td>
                              <td className="py-3 text-[#56585D] whitespace-nowrap">{row[3]}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-4 text-[12px] text-[#56585D]">
                      Illustrative schema rows. Live workspace records appear inside the authenticated console.
                    </p>
                  </div>
                )}

                {activeTab === 'intelligence' && (
                  <div className="grid gap-5 md:grid-cols-3 md:gap-6">
                    {[
                      ['Domain profiles', 'Tracks static HTML viability, feed availability, and hydration signals per host.'],
                      ['Discovery evidence', 'Logs detected RSS, Atom, and XML sitemap endpoints alongside canonical links.'],
                      ['Shadow observation', 'Currently observes and logs candidate strategies without overriding active routing.'],
                    ].map(([title, copy]) => (
                      <div key={title} className="min-w-0 border-t border-[#101116]/12 pt-4">
                        <h4 className="text-[15px] font-semibold text-[#101116]">{title}</h4>
                        <p className="mt-2 text-[14px] leading-[1.6] text-[#56585D]">{copy}</p>
                      </div>
                    ))}
                  </div>
                )}

                {activeTab === 'mcp' && (
                  <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      ['retrieve_url', 'Multi-layer retrieval with optional routing trace'],
                      ['extract_content', 'Clean Markdown and title extraction'],
                      ['extract_structured_data', 'JSON-LD, OpenGraph & Schema.org'],
                      ['check_freshness', 'ETag, Last-Modified & cache age'],
                      ['inspect_source', 'Source Intelligence Registry profile'],
                      ['get_retrieval_trace', 'Full step trace by request ID'],
                    ].map(([name, desc]) => (
                      <div key={name} className="min-w-0 border-t border-[#101116]/12 pt-3.5">
                        <p className="font-mono text-[12px] font-semibold text-[#101116] break-words">
                          {name}
                        </p>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#56585D]">{desc}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
