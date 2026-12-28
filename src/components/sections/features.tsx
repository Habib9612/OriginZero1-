import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/src/lib/utils';

interface LayerStory {
  id: string;
  index: string;
  title: string;
  subtitle: string;
  input: string;
  decision: string;
  outputLabel: string;
  outputBody: string[];
  detail: string;
}

const LAYERS: LayerStory[] = [
  {
    id: 'ghost',
    index: '01',
    title: 'Ghost retrieval',
    subtitle: 'Conditional cache & ETag revalidation',
    input: 'GET https://docs.example.org/api/overview',
    decision: 'ETag matched → HTTP 304 Not Modified',
    outputLabel: 'Cached Markdown returned',
    outputBody: [
      'Reuses verified snapshot stored in memory LRU (or optional Valkey/Redis).',
      'Zero HTML re-parsing when the origin confirms content is unchanged.',
    ],
    detail:
      'Every request checks GHOST before touching external bandwidth or extraction pipelines.',
  },
  {
    id: 'lite',
    index: '02',
    title: 'Lite extraction',
    subtitle: 'Direct HTTP with DNS-pinned sockets',
    input: 'GET https://en.wikipedia.org/wiki/Web_crawler',
    decision: 'Server-rendered HTML → Readability extraction',
    outputLabel: 'Structured article Markdown',
    outputBody: [
      'Fetches raw HTML directly from Node.js after validating resolved public IPs.',
      'Strips navigation chrome, scripts, and boilerplate before serializing clean text.',
    ],
    detail:
      'Handles documentation sites, articles, and static pages without launching Chromium.',
  },
  {
    id: 'edge',
    index: '03',
    title: 'Edge intelligence',
    subtitle: 'Quality evaluation & offline rescue',
    input: 'GET https://journal.example.org/notes/retrieval',
    decision: 'Readability density low → offline Python rescue',
    outputLabel: 'Higher-fidelity HTML extraction',
    outputBody: [
      'Detects thin extractions, client-side shells, and challenge markers automatically.',
      'Dispatches raw HTML to Trafilatura or Scrapling with outbound network disabled.',
    ],
    detail:
      'Offline extractors run in memory only — all network egress stays inside Node.js SSRF guards.',
  },
  {
    id: 'feeds',
    index: '04',
    title: 'Feed-of-Feeds',
    subtitle: 'Native RSS, Atom & XML sitemap discovery',
    input: 'GET https://news.ycombinator.com/rss',
    decision: 'Detected application/rss+xml syndication',
    outputLabel: 'Normalized feed entries',
    outputBody: [
      'Parses native RSS, Atom, and sitemap XML feeds or advertised alternate feed links.',
      'Emits structured titles, canonical URLs, and timestamps as Markdown + metadata.',
    ],
    detail:
      'When a site publishes structured syndication, reading the feed beats scraping rendered HTML.',
  },
  {
    id: 'live',
    index: '05',
    title: 'Live browser execution',
    subtitle: 'Optional sandboxed Playwright context',
    input: 'GET https://app.example.org/changelog',
    decision: 'Unhydrated JS shell → isolated Chromium',
    outputLabel: 'Hydrated DOM extraction',
    outputBody: [
      'Allocated only when static HTML lacks content and LIVE mode is enabled on the host.',
      'Blocks images, fonts, and media while enforcing subrequest SSRF checks.',
    ],
    detail:
      'Available on deployments with Playwright binaries and sufficient RAM; cleanly disabled otherwise.',
  },
];

export function Features() {
  const [activeId, setActiveId] = useState<string>('ghost');
  const current = LAYERS.find((l) => l.id === activeId) ?? LAYERS[0];

  return (
    <section
      id="features"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F6F4FB] py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[680px]">
          <h2 className="text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Give it a URL. Follow the work.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            Select each stage of the OriginZero pipeline to see how a request moves from URL validation to clean, structured output.
          </p>
        </div>

        {/* Mobile / tablet compact horizontal selector so output stays in view */}
        <div
          role="tablist"
          aria-label="Pipeline layers"
          className="mt-8 flex gap-2 overflow-x-auto pb-1 scrollbar-none lg:hidden"
        >
          {LAYERS.map((layer) => {
            const isSelected = layer.id === activeId;
            return (
              <button
                key={layer.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveId(layer.id)}
                className={cn(
                  'inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                  isSelected
                    ? 'border-[#101116] bg-[#101116] text-white'
                    : 'border-[#101116]/15 bg-white text-[#56585D] hover:border-[#101116]/40 hover:text-[#101116]'
                )}
              >
                <span className={cn('font-mono text-[11px] tabular-nums', isSelected ? 'text-white/70' : 'text-[#56585D]/70')}>
                  {layer.index}
                </span>
                <span>{layer.title.split(' ')[0]}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 grid gap-8 lg:mt-14 lg:grid-cols-[0.95fr_1.05fr] lg:items-start lg:gap-14">
          {/* Desktop clean hairline list */}
          <div role="tablist" aria-label="Pipeline layers desktop" className="hidden border-t border-[#101116]/15 lg:block">
            {LAYERS.map((layer) => {
              const isSelected = layer.id === activeId;
              return (
                <button
                  key={layer.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveId(layer.id)}
                  className={cn(
                    'flex w-full items-start justify-between gap-4 border-b border-[#101116]/15 py-5 text-left transition-colors cursor-pointer',
                    isSelected ? 'text-[#101116]' : 'text-[#56585D] hover:text-[#101116]'
                  )}
                >
                  <div className="flex items-baseline gap-4">
                    <span
                      className={cn(
                        'font-mono text-[12px] tabular-nums',
                        isSelected ? 'text-[#101116] font-semibold' : 'text-[#56585D]/70'
                      )}
                    >
                      {layer.index}
                    </span>
                    <div>
                      <span
                        className={cn(
                          'block text-[18px] leading-snug',
                          isSelected ? 'font-semibold text-[#101116]' : 'font-medium'
                        )}
                      >
                        {layer.title}
                      </span>
                      <span className="mt-0.5 block text-[14px] text-[#56585D]">
                        {layer.subtitle}
                      </span>
                    </div>
                  </div>
                  <ArrowRight
                    className={cn(
                      'mt-1.5 size-4 shrink-0 transition-opacity',
                      isSelected ? 'opacity-100 text-[#101116]' : 'opacity-0'
                    )}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>

          {/* Elevated stage document card */}
          <div className="min-w-0 overflow-hidden rounded-[16px] border border-[#D2C8DF] bg-white shadow-[0_24px_60px_-38px_rgba(0,0,0,0.32)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#101116]/10 bg-[#F3EFF8] px-4 py-3 sm:px-6">
              <span className="font-mono text-[11px] font-medium text-[#6D637A]">
                Stage {current.index} — {current.title}
              </span>
              <span className="font-mono text-[11px] text-[#01654C]">Pipeline flow</span>
            </div>

            <div className="space-y-5 p-5 sm:space-y-6 sm:p-8">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#56585D]">
                  1. Input
                </p>
                <p className="mt-1.5 overflow-x-auto rounded-lg border border-[#101116]/8 bg-[#FAFAFA] px-3.5 py-3 font-mono text-[11.5px] text-[#101116] break-all sm:px-4 sm:text-[12px] sm:break-normal">
                  {current.input}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#56585D]">
                  2. Routing decision
                </p>
                <p className="mt-1.5 text-[15.5px] font-semibold text-[#101116] sm:text-[16px]">
                  {current.decision}
                </p>
                <p className="mt-1 text-[14px] leading-[1.6] text-[#56585D]">
                  {current.detail}
                </p>
              </div>

              <div className="border-t border-[#101116]/10 pt-5">
                <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#01654C]">
                  3. {current.outputLabel}
                </p>
                <ul className="mt-2.5 space-y-2 text-[14px] leading-[1.6] text-[#56585D]">
                  {current.outputBody.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
