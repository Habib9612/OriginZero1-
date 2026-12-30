import { useState, useEffect, useCallback } from 'react';
import {
  Compass,
  RefreshCw,
  Search,
  ShieldCheck,
  Clock,
  Activity,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Sparkles,
} from 'lucide-react';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { cn } from '@/src/lib/utils';

interface SourceIntelligencePanelProps {
  initSession: () => Promise<string | null>;
  getHeaders: (tokenOverride?: string | null) => Record<string, string>;
  connectedApiKey?: string | null;
}

interface DomainSummary {
  hostname: string;
  totalRequests: number;
  successRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  confidence: number;
  confidenceLabel: 'low_sample' | 'moderate' | 'high';
  capabilitiesSummary: {
    verified: string[];
    discovered: string[];
    failed: string[];
  };
  recommendedLayer: string | null;
  lastSeenAt: string;
}

function formatDuration(sec: number | null): string {
  if (sec === null || sec === undefined) return 'Insufficient data';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}

export function SourceIntelligencePanel({
  initSession,
  getHeaders,
}: SourceIntelligencePanelProps) {
  const [domains, setDomains] = useState<DomainSummary[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingDomains, setLoadingDomains] = useState(false);
  const [authWarning, setAuthWarning] = useState<string | null>(null);

  const [discoverUrl, setDiscoverUrl] = useState('https://example.com');
  const [refreshDiscover, setRefreshDiscover] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverStatusMsg, setDiscoverStatusMsg] = useState<string | null>(null);

  const [selectedHost, setSelectedHost] = useState<string | null>(null);
  const [domainDetail, setDomainDetail] = useState<any>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [recUrl, setRecUrl] = useState('');
  const [recPolicy, setRecPolicy] = useState('balanced');
  const [recResult, setRecResult] = useState<any>(null);
  const [recLoading, setRecLoading] = useState(false);

  const [shadowMetrics, setShadowMetrics] = useState<any>(null);

  const loadShadowMetrics = useCallback(async () => {
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch('/api/registry/shadow-metrics', {
        headers: getHeaders(token),
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setShadowMetrics(data);
      }
    } catch {}
  }, [initSession, getHeaders]);

  const loadDomains = useCallback(
    async (search = '') => {
      setLoadingDomains(true);
      setAuthWarning(null);
      try {
        const token = await initSession();
        if (!token) {
          setAuthWarning(
            'Authentication required. Sign in or connect an API key (oz_live_...) to load Source Intelligence.'
          );
          setLoadingDomains(false);
          return;
        }
        const qs = new URLSearchParams({ limit: '50' });
        if (search.trim()) qs.set('search', search.trim());
        const res = await fetch(`/api/registry/domains?${qs.toString()}`, {
          headers: getHeaders(token),
          credentials: 'include',
        });
        if (res.ok) {
          const data = await res.json();
          const list: DomainSummary[] = data.domains || [];
          setDomains(list);
          if (!selectedHost && list.length > 0) {
            setSelectedHost(list[0].hostname);
          }
        } else if (res.status === 401 || res.status === 403) {
          const data = await res.json().catch(() => null);
          setAuthWarning(
            data?.error || 'Authentication failed. Please sign in or connect a valid API key.'
          );
        }
      } catch {} finally {
        setLoadingDomains(false);
      }
    },
    [initSession, getHeaders, selectedHost]
  );

  const loadDomainDetail = useCallback(
    async (hostname: string) => {
      setLoadingDetail(true);
      try {
        const token = await initSession();
        if (!token) return;
        const res = await fetch(`/api/registry/domain/${encodeURIComponent(hostname)}`, {
          headers: getHeaders(token),
          credentials: 'include',
        });
        if (res.ok) {
          const data = await res.json();
          setDomainDetail(data);
          setRecUrl(`https://${hostname}/`);
          setRecResult(null);
        }
      } catch {} finally {
        setLoadingDetail(false);
      }
    },
    [initSession, getHeaders]
  );

  useEffect(() => {
    void loadDomains();
    void loadShadowMetrics();
  }, [loadDomains, loadShadowMetrics]);

  useEffect(() => {
    if (selectedHost) {
      void loadDomainDetail(selectedHost);
    }
  }, [selectedHost, loadDomainDetail]);

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    setDiscovering(true);
    setDiscoverError(null);
    setDiscoverStatusMsg(null);
    try {
      const token = await initSession();
      if (!token) {
        setDiscoverError('Session authentication failed.');
        return;
      }
      const res = await fetch('/api/registry/discover', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        body: JSON.stringify({ url: discoverUrl, refresh: refreshDiscover }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDiscoverError(data.error || 'Discovery probe failed.');
        return;
      }
      setDiscoverStatusMsg(
        `${data.hostname}: ${data.verifiedCount} verified, ${data.discoveredCount} discovered, ${data.failedCount} failed (${data.cached ? 'cached' : `${data.probeDurationMs} ms`}).`
      );
      setSelectedHost(data.hostname);
      await loadDomains(searchTerm);
      await loadDomainDetail(data.hostname);
    } catch {
      setDiscoverError('Network error executing discovery probe.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleRecommend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recUrl.trim()) return;
    setRecLoading(true);
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch('/api/registry/recommend', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        body: JSON.stringify({ url: recUrl, policy: recPolicy }),
      });
      if (res.ok) {
        const data = await res.json();
        setRecResult(data);
      }
    } catch {} finally {
      setRecLoading(false);
    }
  };

  const renderCapIcon = (status: string) => {
    if (status === 'verified') {
      return <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden="true" />;
    }
    if (status === 'failed') {
      return <AlertCircle className="size-3.5 text-red-600" aria-hidden="true" />;
    }
    return <HelpCircle className="size-3.5 text-amber-600" aria-hidden="true" />;
  };

  return (
    <div className="space-y-6">
      {authWarning && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950">
          <AlertCircle className="size-4 shrink-0 text-amber-700" />
          <span>{authWarning}</span>
        </div>
      )}

      {/* SIR Shadow Mode Evaluation Card */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h4 className="font-display text-base font-semibold text-foreground">
              SIR Shadow Mode — Observational Telemetry Only
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Compares advisory strategy recommendations against actual retrieval execution outcomes without overriding pipeline routing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadShadowMetrics()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-foreground/40 hover:bg-secondary transition-colors cursor-pointer"
          >
            <RefreshCw className="size-3" />
            <span>Refresh Metrics</span>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 divide-y sm:grid-cols-4 sm:divide-y-0 sm:divide-x divide-border overflow-hidden rounded-lg bg-secondary/65 font-mono text-xs">
          <div className="p-3.5">
            <div className="text-muted-foreground">Consultations</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              {shadowMetrics?.totalShadowConsultations ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
              Insufficient evidence: {shadowMetrics?.insufficientEvidenceCount ?? 0}
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-muted-foreground">Match Rate</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-emerald-700">
              {shadowMetrics?.matchRatePct ?? 0}%
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
              Matches: {shadowMetrics?.matchCount ?? 0} / Mismatches:{' '}
              {shadowMetrics?.mismatchCount ?? 0}
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-muted-foreground">Avg Confidence</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-brand-accent">
              {shadowMetrics?.avgConfidence ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
              Generated: {shadowMetrics?.recommendationsGenerated ?? 0}
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-muted-foreground">Consultation Latency</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              p50: {shadowMetrics?.consultationLatency?.p50Ms ?? 0}ms
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
              p95: {shadowMetrics?.consultationLatency?.p95Ms ?? 0}ms (max{' '}
              {shadowMetrics?.consultationLatency?.maxMs ?? 0}ms)
            </div>
          </div>
        </div>

        {/* Read-only Active Routing status block */}
        <div
          data-testid="sir-active-routing-status"
          className="mt-4 rounded-lg border border-border bg-secondary/40 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="font-mono text-xs font-semibold uppercase tracking-wider text-foreground">
              Active Routing
            </h5>
            <span className="font-mono text-[11px] text-muted-foreground">
              Read-only runtime status
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 divide-x divide-border overflow-hidden rounded-md border border-border bg-card font-mono text-xs">
            <div className="p-3">
              <div className="text-muted-foreground">Mode</div>
              <div className="mt-1 text-sm font-semibold uppercase text-foreground">
                {shadowMetrics?.activeRouting?.mode ?? 'shadow'}
              </div>
            </div>
            <div className="p-3">
              <div className="text-muted-foreground">Hints Applied</div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {shadowMetrics?.activeRouting?.hintsAppliedCount ?? 0}
              </div>
            </div>
            <div className="p-3">
              <div className="text-muted-foreground">Acceptance Rate</div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-emerald-700">
                {shadowMetrics?.activeRouting?.acceptanceRatePct ?? 0}%
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Discovery Runner */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-foreground">
              Source Intelligence Discovery
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Probe robots.txt, sitemaps, llms.txt, RSS/Atom feeds, OpenAPI, and structured metadata with private-address blocking enabled.
            </p>
          </div>
          <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-mono text-[11px] font-medium text-indigo-700">
            Recommendation-Only Mode
          </span>
        </div>

        <form onSubmit={handleDiscover} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="url"
            required
            value={discoverUrl}
            onChange={(e) => setDiscoverUrl(e.target.value)}
            placeholder="https://docs.stripe.com"
            className="min-h-[42px] flex-1 rounded-lg border border-border bg-card px-3.5 py-2.5 font-mono text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
          />
          <label className="inline-flex items-center gap-2 text-xs text-muted-foreground whitespace-nowrap cursor-pointer">
            <input
              type="checkbox"
              checked={refreshDiscover}
              onChange={(e) => setRefreshDiscover(e.target.checked)}
              className="rounded border-border accent-brand-accent"
            />
            Force refresh
          </label>
          <button
            type="submit"
            disabled={discovering}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {discovering ? (
              <RefreshCw className="size-4 animate-spin" />
            ) : (
              <Compass className="size-4" />
            )}
            <span>{discovering ? 'Probing Origin...' : 'Discover Capabilities'}</span>
          </button>
        </form>

        {discoverError && (
          <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 font-mono text-xs text-red-900">
            {discoverError}
          </p>
        )}
        {discoverStatusMsg && (
          <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 font-mono text-xs text-emerald-900">
            {discoverStatusMsg}
          </p>
        )}
      </div>

      {/* Observed Domains Table */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-foreground">
              Registered Domain Profiles
            </h4>
            <p className="text-xs text-muted-foreground">
              Reliability, quality, and capability metrics private to your workspace.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  void loadDomains(e.target.value);
                }}
                placeholder="Filter hostname..."
                className="min-h-[36px] rounded-lg border border-border bg-card py-1.5 pl-8 pr-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadDomains(searchTerm)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-foreground/40 hover:bg-secondary transition-colors cursor-pointer"
            >
              <RefreshCw className={cn('size-3', loadingDomains && 'animate-spin')} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-3 font-medium">Hostname</th>
                <th className="pb-3 font-medium">Requests</th>
                <th className="pb-3 font-medium">Success</th>
                <th className="pb-3 font-medium">Latency (Avg/P95)</th>
                <th className="pb-3 font-medium">Quality</th>
                <th className="pb-3 font-medium">Confidence</th>
                <th className="pb-3 font-medium">Verified Sources</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {domains.map((d) => {
                const isSelected = selectedHost === d.hostname;
                return (
                  <tr
                    key={d.hostname}
                    onClick={() => setSelectedHost(d.hostname)}
                    className={cn(
                      'cursor-pointer transition-colors hover:bg-secondary/60',
                      isSelected && 'bg-indigo-50/60'
                    )}
                  >
                    <td className="py-3 font-semibold">{d.hostname}</td>
                    <td className="py-3 tabular-nums">{d.totalRequests}</td>
                    <td className="py-3 tabular-nums">{Math.round(d.successRate * 100)}%</td>
                    <td className="py-3 tabular-nums text-muted-foreground">
                      {d.avgLatencyMs} / {d.p95LatencyMs} ms
                    </td>
                    <td className="py-3 tabular-nums">Quality: {d.avgQualityScore}/100</td>
                    <td className="py-3 tabular-nums">
                      {d.confidence.toFixed(2)} ({d.confidenceLabel})
                    </td>
                    <td className="py-3 text-muted-foreground">
                      {d.capabilitiesSummary.verified.length > 0
                        ? d.capabilitiesSummary.verified.join(', ')
                        : 'none'}
                    </td>
                  </tr>
                );
              })}
              {domains.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-muted-foreground">
                    We learn how each website behaves as you use it. Retrieve a few pages and profiles will appear here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Domain Detail Inspector */}
      {selectedHost && domainDetail && (
        <div className="space-y-6 rounded-xl border border-border bg-card p-6 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <h4 className="font-display text-base font-semibold text-foreground">
                {domainDetail.hostname}
              </h4>
              <p className="text-xs text-muted-foreground">
                Observed domain capabilities, path-pattern telemetry, freshness profile, and strategy advice.
              </p>
            </div>
            {loadingDetail && (
              <span className="font-mono text-xs text-muted-foreground">Updating...</span>
            )}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 divide-y sm:grid-cols-4 sm:divide-y-0 sm:divide-x divide-border overflow-hidden rounded-lg bg-secondary/65 font-mono text-xs">
            <div className="p-3.5">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Activity className="size-3.5 text-emerald-600" />
                <span>Reliability</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {domainDetail.reliability.totalRequests > 0
                  ? `${Math.round(domainDetail.reliability.successRate * 100)}% (${domainDetail.reliability.successCount}/${domainDetail.reliability.totalRequests})`
                  : 'No retrievals yet'}
              </div>
            </div>

            <div className="p-3.5">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <ShieldCheck className="size-3.5 text-brand-accent" />
                <span>Confidence</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {domainDetail.reliability.confidence.toFixed(2)} ·{' '}
                {domainDetail.reliability.confidenceLabel}
              </div>
            </div>

            <div className="p-3.5">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Clock className="size-3.5 text-amber-600" />
                <span>Freshness Cadence</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatDuration(domainDetail.freshness.estimatedUpdateIntervalSec)}
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                {domainDetail.freshness.freshnessStatus} · 304 hits:{' '}
                {domainDetail.freshness.revalidation304Count}
              </div>
            </div>

            <div className="p-3.5">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <Sparkles className="size-3.5 text-brand-accent" />
                <span>Recommended Layer</span>
              </div>
              <div className="mt-1.5">
                <TierBadge label={domainDetail.recommendation.recommendedLayer} />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {domainDetail.recommendation.matchedScope}
              </div>
            </div>
          </div>

          {/* Capabilities & Evidence */}
          <div>
            <h5 className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Discovered Capabilities &amp; Evidence
            </h5>
            <div className="mt-3 overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border bg-secondary/70 text-muted-foreground uppercase">
                  <tr>
                    <th className="p-3 font-medium">Type</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Scope</th>
                    <th className="p-3 font-medium">Target URL</th>
                    <th className="p-3 font-medium">Evidence / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {(domainDetail.capabilities || []).map((cap: any) => (
                    <tr key={cap.capabilityId}>
                      <td className="p-3 font-semibold">{cap.capabilityType}</td>
                      <td className="p-3">
                        <span className="inline-flex items-center gap-1.5">
                          {renderCapIcon(cap.status)}
                          <span>{cap.status}</span>
                        </span>
                      </td>
                      <td className="p-3 text-muted-foreground">{cap.pathPattern}</td>
                      <td className="max-w-[240px] truncate p-3">{cap.targetUrl}</td>
                      <td className="p-3 text-muted-foreground">
                        {cap.failureReason ||
                          cap.evidence?.[0]?.matchedSignal ||
                          `HTTP ${cap.httpStatus ?? '—'}`}
                      </td>
                    </tr>
                  ))}
                  {(!domainDetail.capabilities || domainDetail.capabilities.length === 0) && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-muted-foreground">
                        No capabilities recorded for this domain yet. Click &ldquo;Discover Capabilities&rdquo; above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Path-Pattern Intelligence */}
          <div>
            <h5 className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Path-Pattern Intelligence
            </h5>
            <div className="mt-3 overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border bg-secondary/70 text-muted-foreground uppercase">
                  <tr>
                    <th className="p-3 font-medium">Path Pattern</th>
                    <th className="p-3 font-medium">Samples</th>
                    <th className="p-3 font-medium">Success</th>
                    <th className="p-3 font-medium">Avg / P95</th>
                    <th className="p-3 font-medium">Quality</th>
                    <th className="p-3 font-medium">Browser Escalations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {(domainDetail.pathProfiles || []).map((pp: any) => (
                    <tr key={pp.pathPattern}>
                      <td className="p-3 font-semibold">{pp.pathPattern}</td>
                      <td className="p-3 tabular-nums">{pp.sampleCount}</td>
                      <td className="p-3 tabular-nums">
                        {pp.successCount}/{pp.sampleCount}
                      </td>
                      <td className="p-3 tabular-nums text-muted-foreground">
                        {pp.avgLatencyMs} / {pp.p95LatencyMs} ms
                      </td>
                      <td className="p-3 tabular-nums">Quality: {pp.avgQualityScore}/100</td>
                      <td className="p-3 tabular-nums">{pp.browserEscalationCount}</td>
                    </tr>
                  ))}
                  {(!domainDetail.pathProfiles || domainDetail.pathProfiles.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No path-level retrievals observed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recommendation-Only Strategy Tester */}
          <div className="rounded-lg bg-secondary/45 p-5">
            <h5 className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Advisory Strategy Inspector (Does Not Alter Routing)
            </h5>
            <form onSubmit={handleRecommend} className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                type="url"
                required
                value={recUrl}
                onChange={(e) => setRecUrl(e.target.value)}
                placeholder={`https://${domainDetail.hostname}/docs/quickstart`}
                className="min-h-[40px] flex-1 rounded-lg border border-border bg-card px-3.5 py-2 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
              <select
                value={recPolicy}
                onChange={(e) => setRecPolicy(e.target.value)}
                className="min-h-[40px] rounded-lg border border-border bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              >
                <option value="balanced">balanced</option>
                <option value="lowest_cost">lowest_cost</option>
                <option value="lowest_latency">lowest_latency</option>
                <option value="max_freshness">max_freshness</option>
              </select>
              <button
                type="submit"
                disabled={recLoading}
                className="min-h-[40px] rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {recLoading ? 'Evaluating...' : 'Evaluate URL'}
              </button>
            </form>

            {(() => {
              const activeRec = recResult?.recommendation || domainDetail.recommendation;
              const elig = activeRec?.eligibility;
              return (
                <div className="mt-4 space-y-3 rounded-lg border border-border bg-card p-4 font-mono text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Suggested: {activeRec.recommendedLayer} ({activeRec.recommendedTier})
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="rounded-md border border-border bg-secondary/70 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        Maturity: {elig?.maturityState ?? 'insufficient'}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        Confidence: {activeRec.confidence.toFixed(2)}
                      </span>
                    </span>
                  </div>

                  {elig && (
                    <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 tabular-nums text-muted-foreground sm:grid-cols-4">
                      <div>
                        Samples: <span className="text-foreground">{elig.sampleCount}</span>
                      </div>
                      <div>
                        Success:{' '}
                        <span className="text-foreground">
                          {Math.round(elig.successRate * 100)}%
                        </span>
                      </div>
                      <div>
                        Span: <span className="text-foreground">{elig.spanHours}h</span>
                      </div>
                      <div>
                        Failures:{' '}
                        <span className="text-foreground">{elig.consecutiveFailures}</span>
                      </div>
                    </div>
                  )}

                  {elig?.suspensionReason && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-950">
                      Suspension / Expiry Reason: {elig.suspensionReason}
                    </div>
                  )}

                  {activeRec.preferredSourceUrl && (
                    <div className="text-foreground">
                      Preferred Source: {activeRec.preferredSourceUrl}
                    </div>
                  )}
                  <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                    {(activeRec.reasons || []).map((reason: string, idx: number) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
