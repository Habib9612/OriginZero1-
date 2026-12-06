import {useRef, useState} from 'react';
import {ArrowRight, Check, Copy, RotateCcw} from 'lucide-react';
import {
  POLICY_OPTIONS,
  PolicyMode,
  RetrievalResult,
  ROUTER_PRESETS,
  RouterPreset,
} from '../data/originZeroData';

type OutputTab = 'markdown' | 'json' | 'sdk';
type SdkLang = 'curl' | 'typescript' | 'python';

export function RetrievalRouterLab() {
  const [urlInput, setUrlInput] = useState(ROUTER_PRESETS[0].url);
  const [policy, setPolicy] = useState<PolicyMode>('balanced');
  const [activePresetId, setActivePresetId] = useState<string>(ROUTER_PRESETS[0].id);
  const [outputTab, setOutputTab] = useState<OutputTab>('markdown');
  const [sdkLang, setSdkLang] = useState<SdkLang>('typescript');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sessionTokenRef = useRef<string | null>(null);
  const [result, setResult] = useState<RetrievalResult>({
    ...ROUTER_PRESETS[0].fallbackBenchmark,
    policy: 'balanced',
    qualityScore: 88,
    cacheStatus: 'MISS',
  });

  const getSessionHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-OriginZero-Preview': '1',
    };
    if (!sessionTokenRef.current) {
      try {
        const res = await fetch('/api/auth/session', {method: 'POST'});
        if (res.ok) {
          const data = (await res.json()) as {token?: string};
          if (data.token) {
            sessionTokenRef.current = data.token;
          }
        }
      } catch {
        // Fallback to same-origin preview isolation header if session endpoint unreachable
      }
    }
    if (sessionTokenRef.current) {
      headers.Authorization = `Bearer ${sessionTokenRef.current}`;
    }
    return headers;
  };

  const executeRetrieval = async (targetUrl: string, targetPolicy: PolicyMode, preset?: RouterPreset) => {
    setLoading(true);
    setError(null);

    try {
      const headers = await getSessionHeaders();
      const response = await fetch('/api/retrieve', {
        method: 'POST',
        headers,
        body: JSON.stringify({url: targetUrl, policy: targetPolicy}),
      });
      const payload = await response.json();

      if (!response.ok) {
        if (preset) {
          setResult({
            ...preset.fallbackBenchmark,
            policy: targetPolicy,
          });
          setError(null);
        } else {
          setError(payload.error || 'Could not retrieve target URL.');
        }
        return;
      }

      setResult(payload as RetrievalResult);
    } catch {
      if (preset) {
        setResult({
          ...preset.fallbackBenchmark,
          policy: targetPolicy,
        });
      } else {
        setError('Network error reaching the OriginZero retrieval endpoint.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActivePresetId('');
    executeRetrieval(urlInput, policy);
  };

  const handleSelectPreset = (preset: RouterPreset) => {
    setActivePresetId(preset.id);
    setUrlInput(preset.url);
    executeRetrieval(preset.url, policy, preset);
  };

  const handleSelectPolicy = (nextPolicy: PolicyMode) => {
    setPolicy(nextPolicy);
    const matchingPreset = ROUTER_PRESETS.find((p) => p.url === urlInput);
    executeRetrieval(urlInput, nextPolicy, matchingPreset);
  };

  const buildSdkCode = (): string => {
    const cleanUrl = urlInput.trim() || ROUTER_PRESETS[0].url;
    if (sdkLang === 'curl') {
      return `curl -X POST https://api.originzero.dev/v1/retrieve \\
  -H "Authorization: Bearer $ORIGINZERO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "${cleanUrl}",
    "policy": "${policy}",
    "format": ["markdown", "json"]
  }'`;
    }
    if (sdkLang === 'python') {
      return `from originzero import OriginZero

client = OriginZero(api_key="oz_live_...")

result = client.retrieve(
    url="${cleanUrl}",
    policy="${policy}",
    formats=["markdown", "json"],
)

print(result.tier, result.latency_ms)
print(result.markdown)`;
    }
    return `import { OriginZero } from '@originzero/sdk';

const client = new OriginZero({ apiKey: process.env.ORIGINZERO_API_KEY });

const result = await client.retrieve({
  url: '${cleanUrl}',
  policy: '${policy}',
  formats: ['markdown', 'json'],
});

console.log(result.selectedTier, result.latencyMs);`;
  };

  const getActiveCodeText = (): string => {
    if (outputTab === 'markdown') return result.markdown;
    if (outputTab === 'json') return JSON.stringify(result.structuredJson, null, 2);
    return buildSdkCode();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(getActiveCodeText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const tierTone =
    result.tierCode === 'tier_1_feed'
      ? 'text-emerald-700'
      : result.tierCode === 'tier_2_http'
        ? 'text-[#1D4ED8]'
        : 'text-amber-700';

  const activePolicyMeta = POLICY_OPTIONS.find((item) => item.id === policy);

  return (
    <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
      {/* Control Toolbar */}
      <div className="border-b border-zinc-200 p-5 sm:p-6">
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <label htmlFor="router-url-input" className="sr-only">
              Target URL to retrieve
            </label>
            <input
              id="router-url-input"
              type="url"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com/article"
              className="w-full rounded-lg border border-zinc-300 bg-[#FAFAFA] px-4 py-2.5 font-mono text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
          >
            {loading ? (
              <>
                <RotateCcw className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Evaluating...</span>
              </>
            ) : (
              <>
                <span>Run Retrieval</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </>
            )}
          </button>
        </form>

        <div className="mt-4 flex flex-col gap-4 pt-4 border-t border-zinc-100 lg:flex-row lg:items-center lg:justify-between">
          {/* Preset Origin Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-zinc-500 mr-1">Sample origins:</span>
            {ROUTER_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-zinc-950 text-white'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 hover:text-zinc-950'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Segmented Policy Selector */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-100 p-1">
            {POLICY_OPTIONS.map((opt) => {
              const selected = policy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectPolicy(opt.id)}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    selected
                      ? 'bg-white text-zinc-950 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-950'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {activePolicyMeta && (
          <p className="mt-3 text-xs text-zinc-500">
            Active policy: <span className="font-medium text-zinc-700">{activePolicyMeta.label}</span> —{' '}
            {activePolicyMeta.summary}
          </p>
        )}
      </div>

      {/* Main Split Output */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left: Routing Decision & Trace */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-zinc-200 p-5 sm:p-6">
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
              <p className="text-sm font-medium text-red-900">Retrieval did not complete</p>
              <p className="mt-1 text-xs leading-relaxed text-red-700">{error}</p>
              <button
                type="button"
                onClick={() => handleSelectPreset(ROUTER_PRESETS[0])}
                className="mt-3 whitespace-nowrap shrink-0 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-red-900 border border-red-200 hover:bg-red-100 transition-colors"
              >
                Reset to sample origin
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-4 animate-pulse" aria-label="Loading retrieval trace">
              <div className="h-6 w-48 rounded bg-zinc-200" />
              <div className="h-12 w-full rounded bg-zinc-100" />
              <div className="grid grid-cols-3 gap-3 pt-2">
                <div className="h-14 rounded bg-zinc-100" />
                <div className="h-14 rounded bg-zinc-100" />
                <div className="h-14 rounded bg-zinc-100" />
              </div>
              <div className="space-y-3 pt-4">
                <div className="h-12 rounded bg-zinc-100" />
                <div className="h-12 rounded bg-zinc-100" />
                <div className="h-12 rounded bg-zinc-100" />
              </div>
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-500">
                  {result.live ? 'Live probe' : 'Benchmark profile'} · HTTP {result.httpStatus}
                  {result.cacheStatus ? ` · Cache ${result.cacheStatus}` : ''}
                </span>
                <span className={`text-xs font-semibold whitespace-nowrap ${tierTone}`}>
                  {result.selectedTier}
                </span>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-zinc-700">{result.reason}</p>

              {/* Tabular Metrics Strip */}
              <div className="mt-5 grid grid-cols-4 divide-x divide-zinc-200 border-y border-zinc-200 py-3.5">
                <div className="pr-3">
                  <div className="text-xs text-zinc-500">Execution</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-zinc-950">
                    {result.latencyMs} ms
                  </div>
                </div>
                <div className="px-3">
                  <div className="text-xs text-zinc-500">Est. / 1k</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-zinc-950">
                    {result.estimatedCostPer1k}
                  </div>
                </div>
                <div className="px-3">
                  <div className="text-xs text-zinc-500">Quality</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-zinc-950">
                    {result.qualityScore ?? 85}/100
                  </div>
                </div>
                <div className="pl-3">
                  <div className="text-xs text-zinc-500">Saved</div>
                  <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-emerald-700">
                    {result.savingsPct}%
                  </div>
                </div>
              </div>

              {/* Execution Trace Steps */}
              <div className="mt-5">
                <h4 className="text-xs font-semibold text-zinc-500">
                  Decision Trace
                </h4>
                <ol className="mt-3 divide-y divide-zinc-100">
                  {result.steps.map((step, index) => {
                    const outcomeLabel =
                      step.outcome === 'hit'
                        ? 'Resolved'
                        : step.outcome === 'escalate'
                          ? 'Escalated'
                          : step.outcome === 'error'
                            ? 'Error'
                            : step.outcome === 'skipped'
                              ? 'Skipped'
                              : 'Checked';

                    const outcomeTextClass =
                      step.outcome === 'hit'
                        ? 'text-emerald-700'
                        : step.outcome === 'escalate'
                          ? 'text-amber-700'
                          : step.outcome === 'error'
                            ? 'text-red-700'
                            : 'text-zinc-500';

                    return (
                      <li key={step.stage} className="py-3 first:pt-1 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-zinc-900">
                            0{index + 1}. {step.stage}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-zinc-500 whitespace-nowrap shrink-0">
                            <span className={`font-sans font-medium mr-2 ${outcomeTextClass}`}>
                              {outcomeLabel}
                            </span>
                            {step.durationMs} ms
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-zinc-600">{step.detail}</p>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Right: Structured Output & SDK Inspector */}
        <div className="lg:col-span-7 bg-[#0B0D11] text-zinc-100 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3">
            <div className="flex items-center gap-1 rounded-md bg-zinc-900 p-1">
              {(
                [
                  {id: 'markdown', label: 'Clean Markdown'},
                  {id: 'json', label: 'Structured JSON'},
                  {id: 'sdk', label: 'SDK Request'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setOutputTab(tab.id)}
                  className={`whitespace-nowrap shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors duration-150 ${
                    outputTab === tab.id
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {outputTab === 'sdk' && (
                <div className="flex items-center gap-1 rounded-md bg-zinc-900 p-1">
                  {(['typescript', 'python', 'curl'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSdkLang(lang)}
                      className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        sdkLang === lang
                          ? 'bg-[#1D4ED8] text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {lang === 'curl' ? 'cURL' : lang}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-5 max-h-[430px]">
            {loading ? (
              <div className="space-y-2.5 animate-pulse">
                <div className="h-4 w-2/3 rounded bg-zinc-800" />
                <div className="h-4 w-5/6 rounded bg-zinc-800" />
                <div className="h-4 w-1/2 rounded bg-zinc-800" />
                <div className="h-4 w-3/4 rounded bg-zinc-800" />
              </div>
            ) : (
              <pre className="font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words">
                <code>{getActiveCodeText()}</code>
              </pre>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 px-5 py-2.5 text-xs text-zinc-400">
            <span className="truncate max-w-[360px] font-mono">{result.url}</span>
            <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
              {result.contentType.split(';')[0]}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
