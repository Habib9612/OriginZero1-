import {useState} from 'react';
import {AlertCircle, Check, Copy, Play, RefreshCw} from 'lucide-react';
import {Button} from '@/src/components/ui/button';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {ProjectSummary} from '@/src/components/dashboard/types';

export function PlaygroundSection({
  projects,
  selectedProjectId,
}: {
  projects: ProjectSummary[];
  selectedProjectId: string;
}) {
  const [url, setUrl] = useState('https://example.com');
  const [policy, setPolicy] = useState<'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness'>('balanced');
  const [bypassCache, setBypassCache] = useState(false);
  const [allowBrowser, setAllowBrowser] = useState(true);
  const [projectId, setProjectId] = useState(selectedProjectId || '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [outputTab, setOutputTab] = useState<'markdown' | 'json' | 'trace'>('markdown');
  const [copiedCurl, setCopiedCurl] = useState(false);

  const originBase =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';

  const curlCommand = `curl -X POST "${originBase}/api/retrieve" \\
  -H "Authorization: Bearer oz_live_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    url,
    policy,
    ...(bypassCache ? {bypassCache: true} : {}),
    ...(!allowBrowser ? {allowBrowser: false} : {}),
    ...(projectId ? {projectId} : {}),
  })}'`;

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiRequest<any>('/api/retrieve', {
        method: 'POST',
        body: {
          url,
          policy,
          bypassCache,
          allowBrowser,
          ...(projectId ? {projectId} : {}),
        },
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval execution failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlCommand);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1800);
    } catch {}
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
          API Playground
        </h2>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Execute real requests through POST /api/retrieve and inspect layer escalation, cache behavior, and Markdown extraction.
        </p>
      </div>

      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <form onSubmit={handleExecute} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <label htmlFor="dash-pg-url" className="mb-1.5 block text-xs font-medium text-[#111111]">
                Target URL
              </label>
              <input
                id="dash-pg-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-3">
              <label htmlFor="dash-pg-policy" className="mb-1.5 block text-xs font-medium text-[#111111]">
                Policy
              </label>
              <select
                id="dash-pg-policy"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as any)}
                className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
              >
                <option value="balanced">balanced</option>
                <option value="lowest_cost">lowest_cost</option>
                <option value="lowest_latency">lowest_latency</option>
                <option value="max_freshness">max_freshness</option>
              </select>
            </div>

            <div className="lg:col-span-3">
              <label htmlFor="dash-pg-project" className="mb-1.5 block text-xs font-medium text-[#111111]">
                Project Scope
              </label>
              <select
                id="dash-pg-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#EAEAEA] pt-4">
            <div className="flex flex-wrap items-center gap-5 text-xs text-[#111111]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bypassCache}
                  onChange={(e) => setBypassCache(e.target.checked)}
                  className="accent-[#111111]"
                />
                <span>Bypass GHOST Cache</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowBrowser}
                  onChange={(e) => setAllowBrowser(e.target.checked)}
                  className="accent-[#111111]"
                />
                <span>Allow LIVE Browser Escalation</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCurl()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
              >
                {copiedCurl ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copiedCurl ? 'Copied cURL' : 'Copy cURL'}</span>
              </button>
              <Button type="submit" disabled={loading} className="cursor-pointer">
                {loading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
                <span>{loading ? 'Executing...' : 'Execute Request'}</span>
              </Button>
            </div>
          </div>
        </form>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-5">
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="text-[#6B7280]">HTTP Status</div>
              <div className="mt-1 font-semibold tabular-nums text-[#111111]">{result.httpStatus}</div>
            </div>
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="text-[#6B7280]">Selected Layer</div>
              <div className="mt-1 font-semibold text-[#111111]">{result.selectedLayer}</div>
            </div>
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="text-[#6B7280]">Cache Status</div>
              <div className="mt-1 font-semibold text-[#111111]">{result.cacheStatus}</div>
            </div>
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="text-[#6B7280]">Latency</div>
              <div className="mt-1 font-semibold tabular-nums text-[#111111]">{result.latencyMs} ms</div>
            </div>
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="text-[#6B7280]">Quality Score</div>
              <div className="mt-1 font-semibold tabular-nums text-[#111111]">{result.qualityScore}/100</div>
            </div>
          </div>

          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#EAEAEA] px-5 py-3">
              <div className="flex items-center gap-2">
                {(['markdown', 'json', 'trace'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setOutputTab(tab)}
                    className={cn(
                      'rounded-lg px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer',
                      outputTab === tab
                        ? 'bg-[#111111] text-[#FFFFFF]'
                        : 'text-[#6B7280] hover:text-[#111111]'
                    )}
                  >
                    {tab === 'markdown' ? 'Markdown' : tab === 'json' ? 'Structured JSON' : 'Pipeline Trace'}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-[#6B7280]">{result.requestId}</span>
            </div>

            <div className="p-5">
              {outputTab === 'markdown' && (
                <pre className="max-h-[420px] overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#111111]">
                  {result.markdown || '(Empty response)'}
                </pre>
              )}
              {outputTab === 'json' && (
                <pre className="max-h-[420px] overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#111111]">
                  {JSON.stringify(result.structuredJson, null, 2)}
                </pre>
              )}
              {outputTab === 'trace' && (
                <div className="space-y-2.5 font-mono text-xs">
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-3 text-[#111111]">
                    {result.reason}
                  </div>
                  {(result.steps || []).map((s: any, idx: number) => (
                    <div key={idx} className="rounded-lg border border-[#EAEAEA] p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#111111]">{s.stage}</span>
                        <span className="tabular-nums text-[#6B7280]">
                          {s.outcome} · {s.durationMs} ms
                        </span>
                      </div>
                      <p className="mt-1 text-[#6B7280]">{s.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
