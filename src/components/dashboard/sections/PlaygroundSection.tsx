import { useState } from 'react';
import { AlertCircle, BookOpen, Check, ChevronDown, ChevronUp, Copy, Play, RefreshCw } from 'lucide-react';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { Button } from '@/src/components/ui/button';
import { ApiError, apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type { ProjectSummary } from '@/src/components/dashboard/types';

export function PlaygroundSection({
  projects,
  selectedProjectId,
  initialShowDocs = false,
}: {
  projects: ProjectSummary[];
  selectedProjectId: string;
  initialShowDocs?: boolean;
}) {
  const [url, setUrl] = useState('https://example.com');
  const [policy, setPolicy] = useState<
    'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness'
  >('balanced');
  const [bypassCache, setBypassCache] = useState(false);
  const [allowBrowser, setAllowBrowser] = useState(true);
  const [maxAgeSeconds, setMaxAgeSeconds] = useState('300');
  const [projectId, setProjectId] = useState(selectedProjectId || '');

  const [loading, setLoading] = useState(false);
  const [errorDetail, setErrorDetail] = useState<{
    message: string;
    status?: number;
    code?: string;
  } | null>(null);
  const [result, setResult] = useState<any>(null);
  const [outputTab, setOutputTab] = useState<'markdown' | 'json' | 'trace'>('markdown');
  const [snippetLang, setSnippetLang] = useState<'curl' | 'typescript' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [showDocs, setShowDocs] = useState(initialShowDocs);

  const originBase =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';

  const parsedMaxAge = maxAgeSeconds.trim() ? Number(maxAgeSeconds) : undefined;
  const payloadObj = {
    url,
    policy,
    ...(bypassCache ? { bypassCache: true } : {}),
    ...(!allowBrowser ? { allowBrowser: false } : {}),
    ...(parsedMaxAge !== undefined && Number.isFinite(parsedMaxAge) && parsedMaxAge !== 300
      ? { maxAgeSeconds: Math.max(0, Math.min(86400, Math.round(parsedMaxAge))) }
      : {}),
    ...(projectId ? { projectId } : {}),
  };

  const snippets: Record<'curl' | 'typescript' | 'python', string> = {
    curl: `curl -X POST "${originBase}/api/retrieve" \\
  -H "Authorization: Bearer oz_live_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(payloadObj)}'`,
    typescript: `const res = await fetch("${originBase}/api/retrieve", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.ORIGINZERO_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(${JSON.stringify(payloadObj, null, 2)}),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(\`\${err.code}: \${err.error}\`);
}

const data = await res.json();
console.log(data.selectedLayer, data.qualityScore, data.markdown);`,
    python: `import os
import requests

resp = requests.post(
    "${originBase}/api/retrieve",
    headers={
        "Authorization": f"Bearer {os.environ['ORIGINZERO_API_KEY']}",
        "Content-Type": "application/json",
    },
    json=${JSON.stringify(payloadObj, null, 4)},
    timeout=30,
)
resp.raise_for_status()
payload = resp.json()
print(payload["selectedLayer"], payload["qualityScore"], payload["markdown"])`,
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorDetail(null);
    setResult(null);
    try {
      const bodyPayload: Record<string, unknown> = {
        url,
        policy,
        bypassCache,
        allowBrowser,
        ...(projectId ? { projectId } : {}),
      };
      if (parsedMaxAge !== undefined && Number.isFinite(parsedMaxAge)) {
        bodyPayload.maxAgeSeconds = Math.max(0, Math.min(86400, Math.round(parsedMaxAge)));
      }
      const res = await apiRequest<any>('/api/retrieve', {
        method: 'POST',
        body: bodyPayload,
      });
      setResult(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorDetail({ message: err.message, status: err.status, code: err.code });
      } else {
        setErrorDetail({
          message: err instanceof Error ? err.message : 'Retrieval execution failed.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippets[snippetLang]);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {}
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            API Playground &amp; Reference
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Execute real requests through POST /api/retrieve and inspect layer escalation, cache behavior, Markdown/JSON extraction, and REST contracts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDocs((prev) => !prev)}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-brand-accent/40 hover:bg-secondary transition-colors cursor-pointer"
        >
          <BookOpen className="size-3.5 text-brand-accent" />
          <span>{showDocs ? 'Hide API Reference' : 'API Reference & Error Codes'}</span>
          {showDocs ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
      </div>

      <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
        <form onSubmit={handleExecute} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <label htmlFor="dash-pg-url" className="mb-1.5 block text-xs font-medium text-foreground">
                Target URL
              </label>
              <input
                id="dash-pg-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="min-h-[42px] w-full rounded-xl border border-border bg-card px-3.5 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>

            <div className="lg:col-span-3">
              <label htmlFor="dash-pg-policy" className="mb-1.5 block text-xs font-medium text-foreground">
                Policy
              </label>
              <select
                id="dash-pg-policy"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as any)}
                className="min-h-[42px] w-full rounded-xl border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              >
                <option value="balanced">balanced</option>
                <option value="lowest_cost">lowest_cost</option>
                <option value="lowest_latency">lowest_latency</option>
                <option value="max_freshness">max_freshness</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="dash-pg-maxage" className="mb-1.5 block text-xs font-medium text-foreground">
                maxAgeSeconds
              </label>
              <input
                id="dash-pg-maxage"
                type="number"
                min={0}
                max={86400}
                value={maxAgeSeconds}
                onChange={(e) => setMaxAgeSeconds(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="dash-pg-project" className="mb-1.5 block text-xs font-medium text-foreground">
                Project Scope
              </label>
              <select
                id="dash-pg-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              >
                <option value="">Workspace default</option>
                {projects.map((p) => (
                  <option key={p.projectId} value={p.projectId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-5 text-xs text-foreground">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bypassCache}
                  onChange={(e) => setBypassCache(e.target.checked)}
                  className="accent-brand-accent"
                />
                <span>Bypass GHOST Cache</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowBrowser}
                  onChange={(e) => setAllowBrowser(e.target.checked)}
                  className="accent-brand-accent"
                />
                <span>Allow LIVE Browser Escalation</span>
              </label>
            </div>

            <Button type="submit" disabled={loading} className="min-h-[42px] cursor-pointer">
              {loading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
              <span>{loading ? 'Executing...' : 'Execute Request'}</span>
            </Button>
          </div>
        </form>
      </div>

      {/* Multi-language Live Request Snippet */}
      <div className="rounded-xl border border-border bg-card p-6 space-y-3 shadow-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(['curl', 'typescript', 'python'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setSnippetLang(lang)}
                className={cn(
                  'rounded-lg px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer',
                  snippetLang === lang
                    ? 'bg-primary text-primary-foreground shadow-subtle'
                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                )}
              >
                {lang}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void handleCopySnippet()}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1 text-xs font-medium text-foreground hover:border-foreground/40 cursor-pointer"
          >
            {copiedSnippet ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
            <span>{copiedSnippet ? 'Copied' : `Copy ${snippetLang}`}</span>
          </button>
        </div>
        <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs leading-relaxed text-slate-100">
          {snippets[snippetLang]}
        </pre>
      </div>

      {errorDetail && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/80 p-4 font-mono text-xs text-red-900"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
          <div>
            <div className="font-semibold">
              {errorDetail.status ? `HTTP ${errorDetail.status}` : 'REQUEST_FAILED'}
              {errorDetail.code ? ` · ${errorDetail.code}` : ''}
            </div>
            <p className="mt-1 text-red-800/80">{errorDetail.message}</p>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-6">
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">HTTP Status</div>
              <div className="mt-1 font-semibold tabular-nums text-emerald-700">
                {result.httpStatus}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">Outcome</div>
              <div className="mt-1 font-semibold text-foreground">
                {result.resultStatus || 'success'}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">Selected Layer</div>
              <div className="mt-1.5">
                <TierBadge label={result.selectedLayer} />
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">Cache Status</div>
              <div className="mt-1 font-semibold text-foreground">{result.cacheStatus}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">Latency</div>
              <div className="mt-1 font-semibold tabular-nums text-foreground">
                {result.latencyMs} ms
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5 shadow-subtle">
              <div className="text-muted-foreground">Quality Score</div>
              <div className="mt-1 font-semibold tabular-nums text-brand-accent">
                {result.qualityScore}/100
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/40 px-5 py-3">
              <div className="flex items-center gap-2">
                {(['markdown', 'json', 'trace'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setOutputTab(tab)}
                    className={cn(
                      'rounded-lg px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer',
                      outputTab === tab
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-card hover:text-foreground'
                    )}
                  >
                    {tab === 'markdown'
                      ? 'Markdown'
                      : tab === 'json'
                        ? 'Structured JSON'
                        : 'Pipeline Trace'}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">{result.requestId}</span>
            </div>

            <div className="p-5">
              {outputTab === 'markdown' && (
                <pre className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-100">
                  {result.markdown || '(Empty response)'}
                </pre>
              )}
              {outputTab === 'json' && (
                <pre className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-emerald-300">
                  {JSON.stringify(result.structuredJson, null, 2)}
                </pre>
              )}
              {outputTab === 'trace' && (
                <div className="space-y-2.5 font-mono text-xs">
                  <div className="rounded-lg border border-border bg-secondary/70 p-3 text-foreground">
                    {result.reason}
                  </div>
                  {(result.steps || []).map((s: any, idx: number) => (
                    <div key={idx} className="rounded-lg border border-border bg-card p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{s.stage}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {s.outcome} · {s.durationMs} ms
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">{s.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible REST API Reference & Error Codes */}
      {showDocs && (
        <div className="space-y-5 border-t border-border pt-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-6 space-y-3 shadow-subtle">
              <h3 className="font-display text-sm font-semibold text-foreground">Authentication</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Pass a workspace API key (<code className="font-mono text-foreground">oz_live_...</code> for production or <code className="font-mono text-foreground">oz_test_...</code> for development) using either header:
              </p>
              <pre className="rounded-xl border border-slate-800 bg-[#0B0F19] p-3 font-mono text-xs text-slate-100">
                {`Authorization: Bearer oz_live_...\n# or\nX-API-Key: oz_live_...`}
              </pre>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Keys can be scoped to specific Projects, renamed, rotated (<code className="font-mono text-foreground">POST /api/keys/:keyId/rotate</code>), and immediately revoked (<code className="font-mono text-foreground">POST /api/keys/revoke</code>).
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-6 space-y-3 shadow-subtle">
              <h3 className="font-display text-sm font-semibold text-foreground">
                Rate Limits &amp; Response Headers
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Every response from <code className="font-mono text-foreground">/api/retrieve</code> exposes per-tenant sliding-window rate headers and retrieval metadata:
              </p>
              <ul className="space-y-1.5 font-mono text-xs text-foreground">
                <li>X-RateLimit-Limit / X-RateLimit-Remaining / X-RateLimit-Reset</li>
                <li>X-OriginZero-Request-Id — Unique persisted audit identifier</li>
                <li>X-OriginZero-Trace-Id — OpenTelemetry distributed trace ID</li>
                <li>X-OriginZero-Layer — Selected layer (ghost_cache, lite_http, live_browser)</li>
                <li>X-OriginZero-Cache — HIT, REVALIDATED_304, MISS, or BYPASS</li>
              </ul>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-subtle">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Request Parameters (POST /api/retrieve)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-2.5 pr-4 font-medium">Field</th>
                    <th className="pb-2.5 pr-4 font-medium">Type</th>
                    <th className="pb-2.5 pr-4 font-medium">Default</th>
                    <th className="pb-2.5 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">url</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">string (required)</td>
                    <td className="py-2.5 pr-4">—</td>
                    <td className="py-2.5 text-muted-foreground">Public http:// or https:// target URL (SSRF-validated).</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">policy</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">enum</td>
                    <td className="py-2.5 pr-4">balanced</td>
                    <td className="py-2.5 text-muted-foreground">balanced, lowest_cost, lowest_latency, or max_freshness.</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">bypassCache</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">boolean</td>
                    <td className="py-2.5 pr-4">false</td>
                    <td className="py-2.5 text-muted-foreground">Skips GHOST cache lookup and forces fresh origin retrieval.</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">allowBrowser</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">boolean</td>
                    <td className="py-2.5 pr-4">true</td>
                    <td className="py-2.5 text-muted-foreground">Allows EDGE to escalate sparse/SPA pages to isolated Chromium LIVE.</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">maxAgeSeconds</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">integer (0..86400)</td>
                    <td className="py-2.5 pr-4">300</td>
                    <td className="py-2.5 text-muted-foreground">Maximum acceptable cached age before conditional 304 revalidation.</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">projectId</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">string (optional)</td>
                    <td className="py-2.5 pr-4">key project</td>
                    <td className="py-2.5 text-muted-foreground">Attributes usage and trace logs to a specific workspace project.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 space-y-3 shadow-subtle">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Structured Error Codes
            </h3>
            <div className="grid grid-cols-1 gap-2 font-mono text-xs sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-secondary/50 p-3">
                <span className="font-semibold text-foreground">400 VALIDATION_ERROR / SSRF_BLOCKED</span>
                <p className="mt-1 text-muted-foreground">
                  Invalid payload or private/metadata IP range blocked.
                </p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/50 p-3">
                <span className="font-semibold text-foreground">401 UNAUTHORIZED</span>
                <p className="mt-1 text-muted-foreground">
                  Missing, expired, or revoked API key or workspace session.
                </p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/50 p-3">
                <span className="font-semibold text-foreground">402 QUOTA_EXCEEDED</span>
                <p className="mt-1 text-muted-foreground">
                  Monthly workspace request or retrieval credit allowance exhausted.
                </p>
              </div>
              <div className="rounded-lg border border-border bg-secondary/50 p-3">
                <span className="font-semibold text-foreground">429 RATE_LIMITED / 503 CIRCUIT_OPEN</span>
                <p className="mt-1 text-muted-foreground">
                  Tenant rate budget exceeded or target origin circuit breaker tripped.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
