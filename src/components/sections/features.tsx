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
    title: 'Instant cache',
    subtitle: 'Already seen it? Answer in ~1ms',
    input: 'GET https://docs.example.org/api/overview',
    decision: 'ETag matched → HTTP 304 Not Modified',
    outputLabel: 'Cached Markdown returned',
    outputBody: [
      "If we've read this page recently and it hasn't changed, we return the saved copy instantly.",
      'Costs almost nothing — no re-downloading, no re-processing.',
    ],
    detail:
      'Every request checks our cache first before downloading anything new.',
  },
  {
    id: 'lite',
    index: '02',
    title: 'Fast direct read',
    subtitle: 'Plain pages read in milliseconds',
    input: 'GET https://en.wikipedia.org/wiki/Web_crawler',
    decision: 'Plain HTML page → direct text extraction',
    outputLabel: 'Clean article Markdown',
    outputBody: [
      'Most of the web is simple pages. We fetch them directly and strip out ads, menus, and clutter.',
      'You get clean text and Markdown — no browser needed.',
    ],
    detail:
      'Handles docs, articles, and static pages without launching a real browser.',
  },
  {
    id: 'edge',
    index: '03',
    title: 'Quality check & rescue',
    subtitle: 'We verify the content is real',
    input: 'GET https://journal.example.org/notes/retrieval',
    decision: 'First read looks thin → second extraction pass',
    outputLabel: 'Higher-quality page extraction',
    outputBody: [
      'We score every page 0–100: is this real content, an empty app shell, or a bot-check page?',
      'If the first read is thin, a second extraction engine takes another pass before we spend money on a browser.',
    ],
    detail:
      'Backup extractors run in memory only — outbound traffic stays protected by private-address blocking.',
  },
  {
    id: 'feeds',
    index: '04',
    title: 'Feed detection',
    subtitle: 'Many sites publish clean feeds',
    input: 'GET https://news.ycombinator.com/rss',
    decision: 'Detected RSS feed',
    outputLabel: 'Clean feed entries',
    outputBody: [
      'News sites and blogs often publish RSS feeds — cleaner than any scraping.',
      'We find and read the feed automatically when one exists.',
    ],
    detail:
      'Reading a published feed is faster, cleaner, and cheaper than parsing a full web page.',
  },
  {
    id: 'live',
    index: '05',
    title: 'Real browser (last resort)',
    subtitle: 'Only when a page truly needs it',
    input: 'GET https://app.example.org/changelog',
    decision: 'Empty JavaScript app shell → isolated browser',
    outputLabel: 'Rendered page extraction',
    outputBody: [
      'Some pages are empty without JavaScript. For those, we open a real browser — isolated and secure.',
      "This costs more, so it only runs when the quality check proves it's needed.",
    ],
    detail:
      'Blocks heavy images and video and blocks private and internal addresses on every subrequest.',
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
            Every page is different. OriginZero checks each one and picks the cheapest way to read
            it — you only pay for a real browser when the page truly needs it.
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
                  'inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-none border px-3.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer',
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
                <p className="mt-1.5 overflow-x-auto rounded-none border border-[#101116]/8 bg-[#FAFAFA] px-3.5 py-3 font-mono text-[11.5px] text-[#101116] break-all sm:px-4 sm:text-[12px] sm:break-normal">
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
