import { useState } from 'react';
import { Check, Copy, Lock } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export type TierKey = 'ghost' | 'lite' | 'edge' | 'feed' | 'live';

interface RoutePreset {
  id: TierKey;
  stage: string;
  label: string;
  url: string;
  mode: string;
  summary: string;
  browser: string;
  cacheNote: string;
  markdown: string;
  json: Record<string, unknown>;
}

const PRESETS: RoutePreset[] = [
  {
    id: 'ghost',
    stage: '01',
    label: 'Ghost',
    url: 'https://docs.example.org/api/overview',
    mode: 'Conditional 304 hit',
    summary:
      'Matches a stored snapshot and ETag via If-None-Match. Returns verified Markdown without re-parsing HTML.',
    browser: 'Not used',
    cacheNote: 'ETag verified (304)',
    markdown: `# API Overview\n\nAuthenticate with a scoped Bearer token or \`X-API-Key\` header.\n\n## Endpoints\n- \`POST /api/retrieve\` — Multi-layer web retrieval\n- \`GET /api/health\` — Active driver and layer status`,
    json: {
      selectedLayer: 'ghost',
      cacheStatus: 'REVALIDATED_304',
      httpStatus: 304,
      browserAllocated: false,
      ssrfGuard: 'dns_pinned',
    },
  },
  {
    id: 'lite',
    stage: '02',
    label: 'Lite',
    url: 'https://en.wikipedia.org/wiki/Web_crawler',
    mode: 'Direct HTTP + Readability',
    summary:
      'Fetches server-rendered HTML over pinned sockets, removes layout chrome, and outputs clean Markdown.',
    browser: 'Not used',
    cacheNote: 'Direct HTTP 200',
    markdown: `# Web crawler\n\nA web crawler systematically browses the web to index and retrieve structured text for search and automated tools.\n\n## Standards\nRespect canonical links, robots policies, and conditional caching headers.`,
    json: {
      selectedLayer: 'lite',
      cacheStatus: 'MISS',
      httpStatus: 200,
      extractionEngine: 'readability',
      browserAllocated: false,
    },
  },
  {
    id: 'edge',
    stage: '03',
    label: 'Edge',
    url: 'https://journal.example.org/notes/retrieval',
    mode: 'Quality gate + offline rescue',
    summary:
      'Scores extraction density and dispatches raw HTML to bounded offline Python rescue adapters with outbound network disabled.',
    browser: 'Not used',
    cacheNote: 'Rescue HTML-only',
    markdown: `# Retrieval Notes\n\nWhen server templates mix dense navigation chrome with prose, quality scoring detects thin extractions before escalating to Chromium.\n\n## Offline Rescue\nHTML is processed in memory with zero outbound network access.`,
    json: {
      selectedLayer: 'edge',
      initialQualityPassed: false,
      rescueAdapter: 'trafilatura_offline',
      outboundNetworkAllowed: false,
      browserAllocated: false,
    },
  },
  {
    id: 'feed',
    stage: '04',
    label: 'Feed-of-Feeds',
    url: 'https://news.ycombinator.com/rss',
    mode: 'RSS / Atom / Sitemap stream',
    summary:
      'Detects native XML syndication or advertised alternate feeds and normalizes structured entries without browser overhead.',
    browser: 'Not used',
    cacheNote: 'application/rss+xml',
    markdown: `# Syndicated Feed Digest\n\n- **OriginZero Retrieval Pipeline** — Conditional cache and direct fetch before a real browser\n- **Private-Address Blocking** — Blocks internal and cloud metadata IP addresses\n- **Machine-Readable Discovery** — OpenAPI 3.1, llms.txt, and MCP descriptors`,
    json: {
      selectedLayer: 'lite_feed',
      encodingFormat: 'application/rss+xml',
      alternateFeedDetected: true,
      browserAllocated: false,
    },
  },
  {
    id: 'live',
    stage: '05',
    label: 'Live',
    url: 'https://app.example.org/changelog',
    mode: 'Isolated Playwright render',
    summary:
      'When static HTML exposes an empty JS root shell and LIVE is enabled on the host, renders inside a sandboxed BrowserContext.',
    browser: 'Allocated (optional)',
    cacheNote: 'Subrequest firewall',
    markdown: `# Product Changelog\n\n## MCP Server\n- Six standardized tools with header-only Bearer or \`X-API-Key\` auth\n- Workspace-private sessions and step-by-step execution trace inspection`,
    json: {
      selectedLayer: 'live',
      spaShellDetected: true,
      browserAllocated: true,
      blockedResourceTypes: ['image', 'font', 'media'],
    },
  },
];

export function InfrastructurePreview() {
  const [selected, setSelected] = useState<TierKey>('ghost');
  const [tab, setTab] = useState<'markdown' | 'json'>('markdown');
  const [copied, setCopied] = useState(false);

  const active = PRESETS.find((p) => p.id === selected) ?? PRESETS[0];
  const output = tab === 'markdown' ? active.markdown : JSON.stringify(active.json, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in sandboxed contexts
    }
  };

  return (
    <div className="overflow-hidden rounded-none border border-oz-line bg-oz-white">
      {/* Window chrome */}
      <div className="flex items-center justify-between gap-3 border-b border-oz-line bg-oz-stone px-4 py-2.5 text-xs text-oz-muted">
        <div className="flex min-w-0 flex-1 items-center gap-2 font-mono text-[11px] text-oz-muted-ink">
          <Lock className="size-3.5 shrink-0 text-oz-indigo" aria-hidden="true" />
          <span className="truncate">{active.url}</span>
        </div>
        <span className="shrink-0 hidden font-mono text-[11px] text-oz-muted-ink sm:inline">
          POST /api/retrieve
        </span>
      </div>

      {/* Horizontal workspace split */}
      <div className="grid lg:grid-cols-[240px_1fr]">
        {/* Stage rail */}
        <aside className="min-w-0 border-b border-oz-line bg-oz-mist p-3 sm:p-4 lg:border-r lg:border-b-0">
          <p className="m-0 px-2 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-oz-muted">
            Retrieval path
          </p>
          <div className="flex gap-1 overflow-x-auto pb-0.5 scrollbar-none lg:flex-col lg:gap-1 lg:overflow-visible">
            {PRESETS.map((preset) => {
              const isActive = preset.id === active.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelected(preset.id)}
                  className={cn(
                    'flex min-h-[40px] items-center justify-between gap-2.5 rounded-none border px-3 py-2 text-left text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer lg:min-h-[38px] lg:w-full',
                    isActive
                      ? 'border-oz-ink bg-oz-ink text-oz-white font-semibold'
                      : 'border-transparent text-oz-muted hover:bg-oz-stone hover:text-oz-ink'
                  )}
                >
                  <span>{preset.label}</span>
                  <span
                    className={cn(
                      'font-mono text-[10px] tabular-nums',
                      isActive ? 'text-oz-lime' : 'text-oz-muted/70'
                    )}
                  >
                    {preset.stage}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-6 hidden px-2.5 text-[11px] leading-relaxed text-oz-muted lg:block">
            Representative example showing how each layer handles a target URL.
          </p>
        </aside>

        {/* Detail + output */}
        <div className="grid min-w-0 md:grid-cols-[0.92fr_1.08fr]">
          <div className="flex min-w-0 flex-col justify-between gap-6 border-b border-oz-line p-5 sm:p-7 md:border-r md:border-b-0">
            <div>
              <p className="m-0 font-mono text-[11px] font-semibold text-oz-indigo">
                {active.mode}
              </p>
              <h2 className="mt-2 mb-0 text-[20px] font-semibold leading-tight tracking-tight text-oz-ink sm:text-[22px]">
                {active.label} layer
              </h2>
              <p className="mt-3 mb-0 text-[14.5px] leading-[1.6] text-oz-muted sm:text-[15px]">
                {active.summary}
              </p>
            </div>

            <dl className="m-0 grid grid-cols-2 gap-4 border-t border-oz-line pt-5 text-[13px]">
              <div className="min-w-0">
                <dt className="text-oz-muted">Browser</dt>
                <dd className="m-0 mt-0.5 font-semibold text-oz-ink break-words">{active.browser}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-oz-muted">Mode</dt>
                <dd className="m-0 mt-0.5 font-semibold text-oz-ink break-words">{active.cacheNote}</dd>
              </div>
            </dl>
          </div>

          <div className="flex min-w-0 flex-col bg-oz-white">
            <div className="flex items-center justify-between gap-3 border-b border-oz-line px-4 py-2 sm:px-5 sm:py-2.5">
              <div role="tablist" aria-label="Response format" className="flex items-center gap-4">
                {(['markdown', 'json'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={tab === mode}
                    onClick={() => setTab(mode)}
                    className={cn(
                      'min-h-[36px] text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap',
                      tab === mode
                        ? 'border-oz-indigo text-oz-indigo'
                        : 'border-transparent text-oz-muted hover:text-oz-ink'
                    )}
                  >
                    {mode === 'markdown' ? 'Markdown output' : 'Trace JSON'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 px-1 text-xs font-medium text-oz-muted hover:text-oz-ink transition-colors cursor-pointer"
              >
                {copied ? <Check className="size-3.5 text-oz-indigo" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <pre className="m-0 min-h-[200px] max-w-full flex-1 overflow-x-auto bg-oz-ink p-4 font-mono text-[11.5px] leading-[1.65] text-oz-stone whitespace-pre-wrap break-words sm:min-h-[240px] sm:p-5 sm:text-xs">
              {output}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
