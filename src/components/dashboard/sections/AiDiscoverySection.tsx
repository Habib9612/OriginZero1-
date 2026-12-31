import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '@/src/lib/apiClient';
import {
  BentoGrid,
  PageHero,
  SectionBand,
  SignatureCard,
  StatStrip,
} from '@/src/components/shared/page';

interface AssetCheckResult {
  path: string;
  contentType: string;
  accessible: boolean;
  bytes: number;
  validSchema: boolean;
  checks: string[];
  issues: string[];
}

interface PageCrawlCheckResult {
  path: string;
  title: string;
  crawlable: boolean;
  hasTitle: boolean;
  hasMetaDescription: boolean;
  hasOpenGraph: boolean;
  hasTwitterCard: boolean;
  hasJsonLd: boolean;
  hasDiscoveryLinks: boolean;
  allowedByRobots: boolean;
  issues: string[];
}

interface McpToolAuditItem {
  name: string;
  hasDescription: boolean;
  hasInputSchema: boolean;
  requiredParams: string[];
  parameterCount: number;
  valid: boolean;
  issues: string[];
}

interface ComprehensionQuestionResult {
  id: string;
  topic: string;
  question: string;
  answerExcerpt: string;
  score: number;
  matchedFacts: string[];
  missingFacts: string[];
  flaggedIssues: string[];
}

interface ModelEvaluationResult {
  modelId: string;
  provider: string;
  mode: 'live_api' | 'document_coverage' | 'not_configured';
  status: 'completed' | 'skipped' | 'error';
  overallScore: number | null;
  evaluatedAt: string;
  note: string;
  questions: ComprehensionQuestionResult[];
}

interface DiscoveryHistoryEntry {
  id: string;
  timestamp: string;
  overall: number;
  crawlability: number;
  documentation: number;
  mcpCompatibility: number;
  apiDiscoverability: number;
  aiComprehension: number;
  evaluationMode: string;
}

interface DiscoveryAuditResponse {
  success: boolean;
  id: string;
  timestamp: string;
  baseUrl: string;
  scores: {
    crawlability: number;
    documentation: number;
    mcpCompatibility: number;
    apiDiscoverability: number;
    aiComprehension: number;
    overall: number;
  };
  assets: AssetCheckResult[];
  pages: PageCrawlCheckResult[];
  mcp: {
    endpoint: string;
    protocolVersion: string;
    transport: string;
    headerOnlyAuth: boolean;
    toolsCount: number;
    validToolsCount: number;
    tools: McpToolAuditItem[];
  };
  comprehension: {
    questionCount: number;
    primaryScore: number;
    evaluations: ModelEvaluationResult[];
  };
  history: DiscoveryHistoryEntry[];
  recommendations: string[];
}

function scoreTone(score: number): string {
  if (score >= 90) return 'text-emerald-600';
  if (score >= 70) return 'text-amber-600';
  return 'text-rose-600';
}

function BoolMark({ ok }: { ok: boolean }) {
  return ok ? (
    <CheckCircle2 className="mx-auto size-4 text-emerald-600" aria-label="Pass" />
  ) : (
    <AlertCircle className="mx-auto size-4 text-rose-500" aria-label="Missing" />
  );
}

export function AiDiscoverySection() {
  const [data, setData] = useState<DiscoveryAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeEvalIdx, setActiveEvalIdx] = useState(0);

  const loadAudit = useCallback(async (record = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DiscoveryAuditResponse>(
        record ? '/api/discovery/audit?record=true' : '/api/discovery/audit'
      );
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Discovery audit.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAudit(false);
  }, [loadAudit]);

  const runEvaluation = async (runLiveModel: boolean) => {
    setEvaluating(true);
    setError(null);
    try {
      const res = await apiRequest<DiscoveryAuditResponse>('/api/discovery/evaluate', {
        method: 'POST',
        body: { runLiveModel },
      });
      setData(res);
      if (runLiveModel) {
        const liveIdx = res.comprehension.evaluations.findIndex((e) => e.mode === 'live_api');
        if (liveIdx >= 0) setActiveEvalIdx(liveIdx);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to run comprehension evaluation.');
    } finally {
      setEvaluating(false);
    }
  };

  const chartData = (data?.history ?? []).slice(-12).map((h) => ({
    label: new Date(h.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    Overall: h.overall,
    Comprehension: h.aiComprehension,
    Crawlability: h.crawlability,
  }));

  const selectedEval = data?.comprehension.evaluations[activeEvalIdx] ?? data?.comprehension.evaluations[0];

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="ink"
        eyebrow="Machine Readability"
        title="AI Discovery Layer"
        subline="Verifiable machine-readable docs, crawler accessibility, MCP schema health, and factual AI comprehension scoring."
        actions={
          <>
            <button
              type="button"
              disabled={loading || evaluating}
              onClick={() => void runEvaluation(false)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-white/30 bg-transparent px-3.5 py-2 text-xs font-semibold text-oz-white hover:border-oz-white hover:bg-oz-white/10 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`size-3.5 ${loading || evaluating ? 'animate-spin' : ''}`} />
              Run &amp; Record Audit
            </button>
            <button
              type="button"
              disabled={loading || evaluating}
              onClick={() => void runEvaluation(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-lime bg-oz-lime px-4 py-2 text-xs font-semibold text-oz-ink hover:bg-oz-white hover:border-oz-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Sparkles className={`size-3.5 ${evaluating ? 'animate-pulse' : ''}`} />
              {evaluating ? 'Evaluating...' : 'Run Live Gemini Eval'}
            </button>
          </>
        }
      />

      {error && (
        <div className="rounded-none border border-red-300 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* Asymmetric Score Bento */}
      {data && (
        <BentoGrid columns={12}>
          <div className="lg:col-span-4">
            <SignatureCard
              accent="lime"
              eyebrow="Composite Score"
              label="Overall Discovery Readiness"
              value={`${data.scores.overall}/100`}
              detail={`Primary comprehension score: ${data.comprehension.primaryScore}/100 across ${data.comprehension.questionCount} grounded questions`}
              icon={Globe}
            />
          </div>
          <div className="lg:col-span-8 flex flex-col gap-3">
            <StatStrip
              compact
              variant="light"
              stats={[
                { label: 'Crawlability', value: `${data.scores.crawlability}`, detail: 'robots.txt & HTML head' },
                { label: 'Documentation', value: `${data.scores.documentation}`, detail: 'llms.txt & guides' },
                { label: 'MCP Compat.', value: `${data.scores.mcpCompatibility}`, detail: `${data.mcp.validToolsCount}/${data.mcp.toolsCount} valid tools` },
              ]}
            />
            <StatStrip
              compact
              variant="stone"
              stats={[
                { label: 'API Discovery', value: `${data.scores.apiDiscoverability}`, detail: 'OpenAPI & discovery links' },
                { label: 'AI Comprehension', value: `${data.scores.aiComprehension}`, detail: 'Factual answer grading', accent: true },
              ]}
            />
          </div>
        </BentoGrid>
      )}

      {/* Historical Trend */}
      {data && chartData.length > 0 && (
        <SectionBand
          compact
          surface="white"
          eyebrow="Trend"
          title="Historical Discovery Trend"
          actions={
            <span className="font-mono text-[11px] text-oz-muted">
              {data.history.length} recorded snapshot{data.history.length === 1 ? '' : 's'}
            </span>
          }
        >
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-oz-line)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-oz-muted)' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--color-oz-muted)' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 0,
                    borderColor: 'var(--color-oz-line)',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="Overall" fill="var(--color-oz-indigo)" radius={[0, 0, 0, 0]} />
                <Bar dataKey="Comprehension" fill="var(--color-success)" radius={[0, 0, 0, 0]} />
                <Bar dataKey="Crawlability" fill="var(--color-oz-ink)" radius={[0, 0, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionBand>
      )}

      {/* Machine-Readable Assets Matrix */}
      {data && (
        <div className="overflow-hidden rounded-none border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border bg-muted/30 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <FileText className="size-4 text-oz-indigo" />
              <h3 className="text-sm font-semibold text-foreground">Machine-Readable Discovery Assets</h3>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">
              Public &amp; unauthenticated
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 font-mono text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Asset Path</th>
                  <th className="px-4 py-2.5">Content-Type</th>
                  <th className="px-4 py-2.5">Size</th>
                  <th className="px-4 py-2.5">Schema</th>
                  <th className="px-4 py-2.5">Verification Checks</th>
                  <th className="px-4 py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.assets.map((asset) => (
                  <tr key={asset.path} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-mono font-semibold text-foreground">{asset.path}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{asset.contentType}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                      {(asset.bytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="px-4 py-3">
                      {asset.validSchema ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-600">
                          <CheckCircle2 className="size-3.5" /> Valid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-rose-600">
                          <AlertCircle className="size-3.5" /> Invalid
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted-foreground">
                      {asset.checks.join(' · ')}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <a
                        href={asset.path}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-oz-indigo hover:underline"
                      >
                        Open <ExternalLink className="size-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Public Page Crawlability Matrix */}
      {data && (
        <div className="overflow-hidden rounded-none border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border bg-muted/30 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Globe className="size-4 text-oz-indigo" />
              <h3 className="text-sm font-semibold text-foreground">Public Page Crawlability &amp; Structured Metadata</h3>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">robots.txt + HTML head audit</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 font-mono text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-3 py-2.5 text-center">Robots</th>
                  <th className="px-3 py-2.5 text-center">Title</th>
                  <th className="px-3 py-2.5 text-center">Desc.</th>
                  <th className="px-3 py-2.5 text-center">OG</th>
                  <th className="px-3 py-2.5 text-center">Twitter</th>
                  <th className="px-3 py-2.5 text-center">JSON-LD</th>
                  <th className="px-3 py-2.5 text-center">Alt. Links</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.pages.map((p) => (
                  <tr key={p.path} className="hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold text-foreground">{p.path}</span>
                      <span className="ml-2 text-[11px] text-muted-foreground">{p.title}</span>
                    </td>
                    <td className="px-3 py-3"><BoolMark ok={p.allowedByRobots} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasTitle} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasMetaDescription} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasOpenGraph} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasTwitterCard} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasJsonLd} /></td>
                    <td className="px-3 py-3"><BoolMark ok={p.hasDiscoveryLinks} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MCP Compatibility */}
      {data && (
        <div className="overflow-hidden rounded-none border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Bot className="size-4 text-oz-indigo" />
              <h3 className="text-sm font-semibold text-foreground">MCP Compatibility &amp; Tool Schema Validator</h3>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-muted-foreground">
              <span>Protocol: {data.mcp.protocolVersion}</span>
              <span>Transport: {data.mcp.transport}</span>
              <span className="inline-flex items-center gap-1 text-emerald-600">
                <ShieldCheck className="size-3.5" /> Header-only Auth
              </span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 font-mono text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Tool Name</th>
                  <th className="px-4 py-2.5">Required Params</th>
                  <th className="px-4 py-2.5">Total Params</th>
                  <th className="px-4 py-2.5">Description</th>
                  <th className="px-4 py-2.5">Schema Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {data.mcp.tools.map((t) => (
                  <tr key={t.name} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 font-semibold text-foreground">{t.name}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{t.requiredParams.join(', ')}</td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{t.parameterCount}</td>
                    <td className="px-4 py-2.5">{t.hasDescription ? 'OK' : 'Short'}</td>
                    <td className="px-4 py-2.5">
                      {t.valid ? (
                        <span className="text-emerald-600">VALID</span>
                      ) : (
                        <span className="text-rose-600">{t.issues.join('; ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AI Comprehension Evaluations */}
      {data && (
        <div className="rounded-none border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">AI Comprehension Evaluation</h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                6 identical factual questions graded strictly against verified OriginZero facts. Unconfigured providers are marked honestly and never simulated.
              </p>
            </div>
            <span className="font-mono text-xs text-muted-foreground">
              Primary Score: <span className={`font-semibold ${scoreTone(data.comprehension.primaryScore)}`}>{data.comprehension.primaryScore}/100</span>
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {data.comprehension.evaluations.map((ev, idx) => (
              <button
                key={`${ev.provider}-${ev.modelId}`}
                type="button"
                onClick={() => setActiveEvalIdx(idx)}
                className={`rounded-none border p-4 text-left transition-colors cursor-pointer ${
                  idx === activeEvalIdx
                    ? 'border-oz-indigo bg-oz-stone'
                    : 'border-border bg-background hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{ev.provider}</span>
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">
                    {ev.status}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">{ev.modelId}</div>
                <div className="mt-2 font-mono text-xl font-bold tabular-nums">
                  {ev.overallScore !== null ? (
                    <span className={scoreTone(ev.overallScore)}>{ev.overallScore}/100</span>
                  ) : (
                    <span className="text-xs font-normal text-muted-foreground">Not executed</span>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground leading-relaxed">{ev.note}</p>
              </button>
            ))}
          </div>

          {selectedEval && selectedEval.questions.length > 0 && (
            <div className="divide-y divide-border rounded-none border border-border">
              {selectedEval.questions.map((q) => (
                <div key={q.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        {q.topic}
                      </span>
                      <div className="text-xs font-semibold text-foreground">{q.question}</div>
                    </div>
                    <span className={`font-mono text-sm font-bold tabular-nums ${scoreTone(q.score)}`}>
                      {q.score}/100
                    </span>
                  </div>
                  <p className="rounded-none bg-muted/40 p-2.5 font-mono text-[11px] text-muted-foreground">
                    {q.answerExcerpt}
                  </p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <span className="text-emerald-700">
                      Matched ({q.matchedFacts.length}): {q.matchedFacts.join(', ') || 'None'}
                    </span>
                    {q.missingFacts.length > 0 && (
                      <span className="text-amber-700">
                        Missing ({q.missingFacts.length}): {q.missingFacts.join(', ')}
                      </span>
                    )}
                    {q.flaggedIssues.length > 0 && (
                      <span className="text-rose-600 font-medium">
                        Flagged: {q.flaggedIssues.join('; ')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recommendations */}
      {data && data.recommendations.length > 0 && (
        <div className="rounded-none border border-amber-200 bg-amber-50/70 p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
            <AlertTriangle className="size-4 text-amber-700" />
            <span>Actionable Discoverability &amp; Accuracy Notes</span>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-amber-950/90">
            {data.recommendations.map((rec) => (
              <li key={rec}>{rec}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
