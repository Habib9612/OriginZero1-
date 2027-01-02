import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Layers,
  RefreshCw,
  Search,
  Zap,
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
import { OnboardingChecklistCard } from '@/src/components/onboarding/OnboardingChecklistCard';
import { TierBadge, getTierColorClasses } from '@/src/components/shared/tier-badge';
import {
  BentoTile,
  DataTable,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
  StatusTracker,
  Timeline,
  type StatusTrackerItem,
  type TimelineItem,
} from '@/src/components/shared/page';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { PUBLIC_LABELS } from '@/src/data/glossary';
import { cn } from '@/src/lib/utils';
import type {
  AnalyticsResponse,
  BillingSummaryResponse,
  ConsoleSectionId,
  OverviewResponse,
  RequestDetail,
} from '@/src/components/dashboard/types';

interface OverviewSectionProps {
  selectedProjectId: string;
  onNavigateSection: (section: ConsoleSectionId) => void;
  onSelectRequest: (requestId: string) => void;
  onResumeOnboarding?: () => void;
}

interface OnboardingChecklistItemState {
  key: 'api_key' | 'first_retrieve' | 'first_document' | 'first_space' | 'first_search';
  completed: boolean;
  completedAt: string | null;
}

interface TenantOnboardingChecklistResponse {
  dismissed: boolean;
  allComplete: boolean;
  completedCount: number;
  totalCount: number;
  items: OnboardingChecklistItemState[];
}

export function OverviewSection({
  selectedProjectId,
  onNavigateSection,
  onSelectRequest,
  onResumeOnboarding,
}: OverviewSectionProps) {
  const { onboarding } = useCustomerAuth();
  const [days, setDays] = useState<number>(30);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [billing, setBilling] = useState<BillingSummaryResponse | null>(null);
  const [latestDetail, setLatestDetail] = useState<RequestDetail | null>(null);
  const [checklistState, setChecklistState] = useState<TenantOnboardingChecklistResponse | null>(null);
  const [checklistDismissedLocal, setChecklistDismissedLocal] = useState(false);
  const [dismissingChecklist, setDismissingChecklist] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      if (selectedProjectId) qs.set('projectId', selectedProjectId);

      const [overviewRes, analyticsRes, billingRes, checklistRes] = await Promise.all([
        apiRequest<OverviewResponse>(`/api/overview?${qs.toString()}`),
        apiRequest<AnalyticsResponse>(`/api/analytics?${qs.toString()}`).catch(() => null),
        apiRequest<BillingSummaryResponse>('/api/billing/summary').catch(() => null),
        apiRequest<TenantOnboardingChecklistResponse>('/api/model-intelligence/onboarding').catch(
          () => null
        ),
      ]);

      setData(overviewRes);
      setAnalytics(analyticsRes);
      setBilling(billingRes);
      setChecklistState(checklistRes);

      if (overviewRes.recentRequests.length > 0) {
        try {
          const detailRes = await apiRequest<{ request: RequestDetail }>(
            `/api/requests/${encodeURIComponent(overviewRes.recentRequests[0].requestId)}`
          );
          setLatestDetail(detailRes.request);
        } catch {
          setLatestDetail(null);
        }
      } else {
        setLatestDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace overview.');
    } finally {
      setLoading(false);
    }
  }, [days, selectedProjectId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredRecent = (data?.recentRequests || []).filter((item) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      item.requestId.toLowerCase().includes(q) ||
      item.hostname.toLowerCase().includes(q) ||
      item.url.toLowerCase().includes(q) ||
      item.layer.toLowerCase().includes(q)
    );
  });

  const kpis = data?.kpis;
  const sub = billing?.subscription;
  const usage = billing?.usage;
  const reqPct =
    usage && usage.requestsLimit > 0
      ? Math.min(100, Math.round((usage.requestsUsed / usage.requestsLimit) * 100))
      : 0;
  const credPct =
    usage && usage.creditsLimit > 0
      ? Math.min(100, Math.round((usage.creditsUsed / usage.creditsLimit) * 100))
      : 0;

  const chartData = (analytics?.dailySeries || []).slice(-14).map((d) => ({
    ...d,
    freshRequests: Math.max(0, d.requests - d.cacheHits),
  }));

  const volumeSpark = chartData.map((d) => d.requests);
  const hitRateSpark = chartData.map((d) =>
    d.requests > 0 ? Math.round((d.cacheHits / d.requests) * 100) : 0
  );
  const trackerItems: StatusTrackerItem[] =
    (data?.recentRequests || []).length > 0
      ? (data?.recentRequests || []).slice(0, 24).map((r) => ({
          id: r.requestId,
          label: `${r.hostname} (${r.layer})`,
          status: r.failed
            ? 'incident'
            : r.resultStatus && r.resultStatus !== 'ok' && r.resultStatus !== 'success'
              ? 'degraded'
              : 'ok',
          detail: `${r.latencyMs} ms · ${r.cacheStatus}`,
        }))
      : ['Cache', 'Direct fetch', 'Quality check', 'Browser'].map((layer) => ({
          id: `layer-${layer}`,
          label: layer,
          status: 'idle',
          detail: 'No requests recorded yet',
        }));

  const decisionTimelineItems: TimelineItem[] = (latestDetail?.steps || []).map((step, i) => ({
    id: `${step.stage}-${i}`,
    icon: step.outcome === 'hit' ? CheckCircle2 : step.outcome === 'error' ? Activity : Layers,
    tone:
      step.outcome === 'hit'
        ? 'lime'
        : step.outcome === 'error'
          ? 'danger'
          : 'indigo',
    title: step.stage,
    timestamp: `${step.durationMs} ms`,
    badge: (
      <span
        className={cn(
          'rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase',
          step.outcome === 'hit'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : step.outcome === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-oz-line bg-oz-mist text-oz-muted'
        )}
      >
        {step.outcome}
      </span>
    ),
    description: step.detail,
  }));

  const handleDismissChecklist = useCallback(async () => {
    setDismissingChecklist(true);
    try {
      await apiRequest('/api/model-intelligence/onboarding/dismiss', { method: 'POST' });
      setChecklistState((prev) => (prev ? { ...prev, dismissed: true } : prev));
      setChecklistDismissedLocal(true);
    } catch {
      // Fall back to hiding for this view if the server does not yet support dismissal
      setChecklistDismissedLocal(true);
    } finally {
      setDismissingChecklist(false);
    }
  }, []);

  const showOnboardingChecklist = Boolean(onboarding && !onboarding.completed);
  const hasApiKeys = (kpis?.activeApiKeys ?? 0) > 0;
  const hasRequests = (kpis?.totalRequests ?? 0) > 0;

  const serverItemsByKey = new Map(
    (checklistState?.items ?? []).map((item) => [item.key, item])
  );

  const quickStartItems: Array<{
    key: OnboardingChecklistItemState['key'];
    label: string;
    done: boolean;
    onClick?: () => void;
    href?: string;
  }> = [
    {
      key: 'api_key',
      label: 'Create your first API key',
      done: checklistState ? Boolean(serverItemsByKey.get('api_key')?.completed) : hasApiKeys,
      onClick: () => onNavigateSection('keys'),
    },
    {
      key: 'first_retrieve',
      label: 'Retrieve your first web page',
      done: checklistState
        ? Boolean(serverItemsByKey.get('first_retrieve')?.completed)
        : hasRequests,
      onClick: () => onNavigateSection('playground'),
    },
    {
      key: 'first_document',
      label: 'Upload a document to the vault',
      done: Boolean(serverItemsByKey.get('first_document')?.completed),
      href: '/studio/vault',
    },
    {
      key: 'first_space',
      label: 'Create a knowledge space',
      done: Boolean(serverItemsByKey.get('first_space')?.completed),
      href: '/studio/spaces',
    },
    {
      key: 'first_search',
      label: 'Run your first search',
      done: Boolean(serverItemsByKey.get('first_search')?.completed),
      href: '/studio/retrieval',
    },
  ];

  const completedChecklistCount = quickStartItems.filter((i) => i.done).length;
  const isDismissed = Boolean(checklistDismissedLocal || checklistState?.dismissed);
  const showQuickStartCard = Boolean(
    !loading &&
      data &&
      !isDismissed &&
      (checklistState ? !checklistState.allComplete : !hasApiKeys || !hasRequests)
  );

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Agent Console"
        title="Overview"
        subline="Track web requests, cache savings, and monthly quota usage."
        actions={
          <>
            <select
              aria-label="Date window"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="min-h-[40px] rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-3.5 py-1.5 text-xs font-semibold text-oz-white hover:bg-oz-indigo hover:border-oz-indigo transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      {showQuickStartCard && (
        <section
          aria-label="Get started checklist"
          className="rounded-none border border-oz-line bg-oz-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-oz-line">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-oz-ink">Get started</h2>
                <span className="font-mono text-[11px] tabular-nums text-oz-muted">
                  {completedChecklistCount}/{quickStartItems.length} done
                </span>
              </div>
              <p className="mt-0.5 text-xs text-oz-muted">
                Complete these steps to fetch web pages and search your own documents.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <a
                href="/docs#quickstart"
                className="inline-flex items-center gap-1 text-xs font-medium text-oz-indigo hover:underline"
              >
                <span>Quickstart guide</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
              <button
                type="button"
                disabled={dismissingChecklist}
                onClick={() => void handleDismissChecklist()}
                className="text-xs font-medium text-oz-muted hover:text-oz-ink hover:underline cursor-pointer disabled:opacity-50"
              >
                {dismissingChecklist ? 'Saving...' : "Don't show again"}
              </button>
            </div>
          </div>
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {quickStartItems.map((item) => (
              <li key={item.label}>
                {item.href ? (
                  <a
                    href={item.href}
                    className="flex min-h-[40px] items-center gap-2.5 rounded-none border border-oz-line bg-oz-mist/60 px-3 py-2 text-xs font-medium text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-stone"
                  >
                    {item.done ? (
                      <span className="flex size-4 shrink-0 items-center justify-center bg-emerald-600 text-white">
                        <Check className="size-3" aria-hidden="true" />
                      </span>
                    ) : (
                      <Circle className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                    )}
                    <span className={cn('truncate', item.done && 'line-through text-oz-muted')}>
                      {item.label}
                    </span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="flex w-full min-h-[40px] items-center gap-2.5 rounded-none border border-oz-line bg-oz-mist/60 px-3 py-2 text-left text-xs font-medium text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-stone cursor-pointer"
                  >
                    {item.done ? (
                      <span className="flex size-4 shrink-0 items-center justify-center bg-emerald-600 text-white">
                        <Check className="size-3" aria-hidden="true" />
                      </span>
                    ) : (
                      <Circle className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                    )}
                    <span className={cn('truncate', item.done && 'line-through text-oz-muted')}>
                      {item.label}
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <OnboardingChecklistCard
        onNavigateSection={onNavigateSection}
        onResumeWizard={showOnboardingChecklist ? onResumeOnboarding : undefined}
      />

      {/* Tremor-style KPI row: Hero StatCard (2 cols) + 3 supporting StatCards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          variant="lime"
          colSpanHero
          label="Cache hit rate"
          value={loading && !data ? '—' : `${kpis?.cacheHitRatePct ?? 0}%`}
          tickerValue={loading && !data ? undefined : kpis?.cacheHitRatePct ?? 0}
          tickerSuffix="%"
          delta={`Last ${days}d`}
          deltaTone={(kpis?.cacheHitRatePct ?? 0) >= 50 ? 'positive' : 'neutral'}
          detail={`Cache backend: ${data?.runtime.cacheBackend || 'memory'} · Reuses fresh results to save latency`}
          icon={Zap}
          sparkline={hitRateSpark}
          progress={kpis?.cacheHitRatePct ?? 0}
          progressLabel="Cache efficiency"
        />
        <StatCard
          label={`Total Requests (${days}d)`}
          value={loading && !data ? '—' : (kpis?.totalRequests ?? 0).toLocaleString()}
          tickerValue={loading && !data ? undefined : kpis?.totalRequests ?? 0}
          delta={`${kpis?.successRatePct ?? 0}% ok`}
          deltaTone={(kpis?.successRatePct ?? 0) >= 95 ? 'positive' : 'neutral'}
          detail={`Success: ${kpis?.successRatePct ?? 0}% · Failed: ${kpis?.failedRequests ?? 0}`}
          icon={Activity}
          sparkline={volumeSpark}
        />
        <StatCard
          label="Latency (Avg / P95)"
          value={loading && !data ? '—' : `${kpis?.avgLatencyMs ?? 0} ms`}
          tickerValue={loading && !data ? undefined : kpis?.avgLatencyMs ?? 0}
          tickerSuffix=" ms"
          detail={`P95: ${kpis?.p95LatencyMs ?? 0} ms · Quality: ${analytics?.avgQualityScore ?? 0}/100`}
          icon={Clock}
        />
        <StatCard
          label="Credits Consumed"
          value={loading && !data ? '—' : (kpis?.costUnitsUsed ?? 0).toLocaleString()}
          tickerValue={loading && !data ? undefined : kpis?.costUnitsUsed ?? 0}
          detail={`${kpis?.activeProjects ?? 0} projects · ${kpis?.activeApiKeys ?? 0} active keys`}
          icon={Layers}
        />
      </div>

      {/* Compact Model Studio launch banner */}
      <BentoTile surface="ink" className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 md:p-5">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-oz-lime">
            Model Studio
          </div>
          <h2 className="mt-1 text-sm font-semibold text-oz-white">
            Your data, knowledge spaces &amp; connected AI models
          </h2>
          <p className="mt-0.5 text-xs text-oz-inverse-muted">
            Connect Notion, Slack, Drive, and Postgres, save files in your document vault, and chat with cited answers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="/studio/model-intelligence"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-oz-lime bg-oz-lime px-3.5 py-2 text-xs font-semibold text-oz-ink hover:bg-oz-white hover:border-oz-white transition-colors whitespace-nowrap"
          >
            <span>{PUBLIC_LABELS.modelOverview}</span>
            <ArrowRight className="size-3.5" />
          </a>
          <a
            href="/studio/workspace"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-oz-white/30 bg-transparent px-3.5 py-2 text-xs font-semibold text-oz-white hover:border-oz-white hover:bg-oz-white/10 transition-colors whitespace-nowrap"
          >
            <span>{PUBLIC_LABELS.workspace}</span>
          </a>
        </div>
      </BentoTile>

      {error && (
        <div className="rounded-none border border-red-300 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* Subscription & Monthly Quota Strip */}
      {sub && usage && (
        <div className="rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-oz-line">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-sm font-semibold text-oz-ink">
                {sub.planName} Plan ({sub.planCode})
              </span>
              <span className="rounded-none bg-oz-stone border border-oz-violet px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-oz-indigo">
                {sub.status}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('billing')}
              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-oz-indigo hover:underline cursor-pointer"
            >
              <span>Manage Plan &amp; Quotas</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3 font-mono text-xs">
            <div>
              <div className="flex items-center justify-between text-oz-muted">
                <span>Monthly Requests</span>
                <span className="tabular-nums font-semibold text-oz-ink">
                  {usage.requestsUsed.toLocaleString()} / {usage.requestsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden bg-oz-stone">
                <div className="h-full bg-oz-indigo transition-all" style={{ width: `${reqPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-oz-muted tabular-nums">
                {usage.requestsRemaining.toLocaleString()} remaining this period
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-oz-muted">
                <span>Retrieval Credits</span>
                <span className="tabular-nums font-semibold text-oz-ink">
                  {usage.creditsUsed.toLocaleString()} / {usage.creditsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden bg-oz-stone">
                <div className="h-full bg-emerald-600 transition-all" style={{ width: `${credPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-oz-muted tabular-nums">
                {usage.creditsRemaining.toLocaleString()} credits remaining
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-oz-line rounded-none border border-oz-line bg-oz-mist">
              <div className="p-3">
                <div className="text-[11px] text-oz-muted">Projects</div>
                <div className="mt-1 font-semibold tabular-nums text-oz-ink">
                  {usage.activeProjects} / {usage.maxProjects}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-oz-muted">API Keys</div>
                <div className="mt-1 font-semibold tabular-nums text-oz-ink">
                  {usage.activeApiKeys} / {usage.maxApiKeys}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Asymmetric shadcn-style 4/3 grid: Daily Volume chart + Layer Routing & Recent Retrievals */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-7">
        <div className="lg:col-span-4 rounded-none border border-oz-line bg-oz-white p-6">
          <div className="flex items-center justify-between pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-oz-ink">
                Daily Request &amp; Cache Volume
              </h3>
              <p className="mt-0.5 text-xs text-oz-muted">
                Direct fetches vs. cached hits (last 14 active days).
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-oz-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-none bg-oz-indigo" />
                Origin
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-none bg-oz-lime border border-oz-ink/20" />
                Cache hit
              </span>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="var(--color-oz-stone)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: 'var(--color-oz-muted)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v: string) => v.slice(5)}
                    axisLine={{ stroke: 'var(--color-oz-line)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: 'var(--color-oz-muted)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--color-oz-white)',
                      borderColor: 'var(--color-oz-line)',
                      borderRadius: '0px',
                      boxShadow: '0 4px 12px -2px rgba(14, 13, 20, 0.08)',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono',
                      color: 'var(--color-oz-ink)',
                    }}
                  />
                  <Bar
                    dataKey="freshRequests"
                    name="Origin Retrievals"
                    stackId="vol"
                    fill="var(--color-oz-indigo)"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="cacheHits"
                    name="Cache hits"
                    stackId="vol"
                    fill="var(--color-oz-lime)"
                    radius={[0, 0, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              icon={Activity}
              title="No daily volume recorded yet"
              description="Execute retrievals in the Playground or API to populate daily volume telemetry."
              actionLabel="Open Playground"
              onAction={() => onNavigateSection('playground')}
            />
          )}
        </div>

        <div className="lg:col-span-3 rounded-none border border-oz-line bg-oz-white p-6 space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-oz-ink">
              Layer Routing Distribution
            </h3>
            <p className="mt-0.5 text-xs text-oz-muted">
              Cache → direct fetch → quality check → browser resolution in this window.
            </p>
          </div>

          {(data?.layerDistribution || []).length > 0 ? (
            <div className="space-y-3">
              {data!.layerDistribution.map((layer) => {
                const tierColor = getTierColorClasses(layer.layer);
                return (
                  <div key={layer.layer} className="space-y-1.5 font-mono text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <TierBadge label={layer.layer} />
                      <span className="tabular-nums text-oz-muted">
                        {layer.count} ({layer.pct}%) · {layer.avgLatencyMs} ms
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden bg-oz-stone">
                      <div
                        className={cn('h-full transition-all', tierColor.bar)}
                        style={{ width: `${Math.min(100, Math.max(4, layer.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-none border border-oz-line bg-oz-mist p-4 font-mono text-xs text-oz-muted">
              No layer routing distribution recorded yet.
            </div>
          )}

          {(analytics?.domainBreakdown || []).length > 0 && (
            <div className="border-t border-oz-line pt-4">
              <h4 className="font-mono text-[11px] font-semibold uppercase text-oz-muted">
                Top Target Hostnames
              </h4>
              <div className="mt-2.5 space-y-2 font-mono text-xs">
                {analytics!.domainBreakdown.slice(0, 4).map((d) => (
                  <div
                    key={d.hostname}
                    className="flex items-center justify-between gap-2 text-oz-ink"
                  >
                    <span className="truncate font-medium">{d.hostname}</span>
                    <span className="shrink-0 tabular-nums text-oz-muted">
                      {d.requests} req · {d.avgLatencyMs} ms
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tremor-style StatusTracker for recent layer/request health */}
      <StatusTracker
        title="Pipeline Request Health (Recent Window)"
        summary={`${kpis?.successRatePct ?? 0}% success rate`}
        leftLabel="Oldest recorded"
        rightLabel="Latest"
        items={trackerItems}
      />

      {/* Latest Recorded Pipeline Decision Trace */}
      <SectionBand
        compact
        surface="stone"
        eyebrow="Decision Trail"
        title="Recorded Pipeline Execution Trace"
        description={
          latestDetail
            ? `Latest recorded decision for ${latestDetail.hostname} (${latestDetail.requestId})`
            : 'Run a request via the API or Playground to inspect the step-by-step routing trace.'
        }
        actions={
          latestDetail ? (
            <button
              type="button"
              onClick={() => onSelectRequest(latestDetail.requestId)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 font-mono text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
            >
              <span>Inspect Full Trace</span>
              <ArrowRight className="size-3.5" />
            </button>
          ) : undefined
        }
      >
        {latestDetail && latestDetail.steps.length > 0 ? (
          <div className="space-y-4">
            <div className="rounded-none border border-oz-line bg-oz-white p-5">
              <Timeline items={decisionTimelineItems} />
            </div>
            {latestDetail.decision?.reason && (
              <div className="rounded-none border border-oz-line bg-oz-white px-4 py-3 font-mono text-xs text-oz-ink">
                <span className="font-semibold">Decision: </span>
                <span className="text-oz-muted">{latestDetail.decision.reason}</span>
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            icon={Layers}
            title="No request traces recorded yet"
            description="No request traces recorded yet in this workspace scope. Run a live retrieval to see the decision trail."
            actionLabel="Open Playground"
            onAction={() => onNavigateSection('playground')}
          />
        )}
      </SectionBand>

      {/* Recent Requests DataTable */}
      <DataTable
        eyebrow="Activity Log"
        title="Recent Requests"
        count={filteredRecent.length}
        toolbar={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-oz-muted" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter host, URL, ID..."
                className="h-9 rounded-none border border-oz-line bg-oz-white py-1.5 pr-3 pl-8 text-xs text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('requests')}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>View All</span>
              <ArrowRight className="size-3.5" />
            </button>
          </>
        }
      >
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-oz-line bg-oz-mist/40 text-[10px] text-oz-muted uppercase tracking-[0.08em]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Request ID</th>
              <th className="px-3 py-2.5 font-medium">Target</th>
              <th className="px-3 py-2.5 font-medium">Layer</th>
              <th className="px-3 py-2.5 font-medium">Cache</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 font-medium">Latency</th>
              <th className="px-4 py-2.5 font-medium text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-oz-line text-oz-ink">
            {filteredRecent.map((item) => (
              <tr
                key={item.requestId}
                onClick={() => onSelectRequest(item.requestId)}
                className="hover:bg-oz-stone/40 cursor-pointer transition-colors"
              >
                <td className="px-4 py-2.5 font-medium">{item.requestId}</td>
                <td className="max-w-[220px] truncate px-3 py-2.5 text-oz-muted">{item.url}</td>
                <td className="px-3 py-2.5">
                  <TierBadge label={item.layer} />
                </td>
                <td className="px-3 py-2.5 text-oz-muted">{item.cacheStatus}</td>
                <td className="px-3 py-2.5">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-none px-1.5 py-0.5 text-[11px] font-medium border',
                      item.failed
                        ? 'border-red-300 bg-red-50 text-red-700 font-semibold'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    )}
                  >
                    {item.httpStatus ?? (item.failed ? 'ERR' : 'OK')} · {item.resultStatus}
                  </span>
                </td>
                <td className="px-3 py-2.5 tabular-nums">{item.latencyMs} ms</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-oz-muted">
                  {new Date(item.timestamp).toLocaleTimeString()}
                </td>
              </tr>
            ))}
            {!loading && filteredRecent.length === 0 && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-oz-muted">
                  No requests match the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DataTable>
    </div>
  );
}
