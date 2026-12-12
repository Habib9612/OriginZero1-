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
      return <CheckCircle2 className="size-3.5 text-[#111111]" aria-hidden="true" />;
    }
    if (status === 'failed') {
      return <AlertCircle className="size-3.5 text-[#6B7280]" aria-hidden="true" />;
    }
    return <HelpCircle className="size-3.5 text-[#6B7280]" aria-hidden="true" />;
  };

  return (
    <div className="space-y-6">
      {authWarning && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#111111]/25 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          <AlertCircle className="size-4 shrink-0" />
          <span>{authWarning}</span>
        </div>
      )}

      {/* SIR Shadow Mode Evaluation Card */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAEAEA] pb-4">
          <div>
            <h4 className="font-display text-base font-semibold text-[#111111]">
              SIR Shadow Mode — Observational Telemetry Only
            </h4>
            <p className="mt-1 text-xs text-[#6B7280]">
              Compares advisory strategy recommendations against actual retrieval execution outcomes without overriding pipeline routing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadShadowMetrics()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            <RefreshCw className="size-3" />
            <span>Refresh Metrics</span>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
            <div className="text-[#6B7280]">Consultations</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
              {shadowMetrics?.totalShadowConsultations ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7280]">
              Insufficient evidence: {shadowMetrics?.insufficientEvidenceCount ?? 0}
            </div>
          </div>

          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
            <div className="text-[#6B7280]">Match Rate</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
              {shadowMetrics?.matchRatePct ?? 0}%
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7280]">
              Matches: {shadowMetrics?.matchCount ?? 0} / Mismatches:{' '}
              {shadowMetrics?.mismatchCount ?? 0}
            </div>
          </div>

          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
            <div className="text-[#6B7280]">Avg Confidence</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
              {shadowMetrics?.avgConfidence ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7280]">
              Generated: {shadowMetrics?.recommendationsGenerated ?? 0}
            </div>
          </div>

          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
            <div className="text-[#6B7280]">Consultation Latency</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
              p50: {shadowMetrics?.consultationLatency?.p50Ms ?? 0}ms
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B7280]">
              p95: {shadowMetrics?.consultationLatency?.p95Ms ?? 0}ms (max{' '}
              {shadowMetrics?.consultationLatency?.maxMs ?? 0}ms)
            </div>
          </div>
        </div>
      </div>

      {/* Discovery Runner */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-[#111111]">
              Source Intelligence Discovery
            </h4>
            <p className="mt-1 text-xs text-[#6B7280]">
              Probe robots.txt, sitemaps, llms.txt, RSS/Atom feeds, OpenAPI, and structured metadata over SSRF-pinned sockets.
            </p>
          </div>
          <span className="rounded-md border border-[#EAEAEA] bg-[#F7F7F7] px-2.5 py-1 font-mono text-[11px] text-[#6B7280]">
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
            className="min-h-[42px] flex-1 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-4 py-2.5 font-mono text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
          />
          <label className="inline-flex items-center gap-2 text-xs text-[#6B7280] whitespace-nowrap cursor-pointer">
            <input
              type="checkbox"
              checked={refreshDiscover}
              onChange={(e) => setRefreshDiscover(e.target.checked)}
              className="rounded border-[#EAEAEA] accent-[#111111]"
            />
            Force refresh
          </label>
          <button
            type="submit"
            disabled={discovering}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-sm font-medium text-[#FFFFFF] transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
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
          <p role="alert" className="mt-3 font-mono text-xs text-[#111111]">
            {discoverError}
          </p>
        )}
        {discoverStatusMsg && (
          <p className="mt-3 font-mono text-xs text-[#111111]">{discoverStatusMsg}</p>
        )}
      </div>

      {/* Observed Domains Table */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-[#111111]">
              Registered Domain Profiles
            </h4>
            <p className="text-xs text-[#6B7280]">
              Tenant-scoped reliability, quality, and capability metrics persisted in SQLite.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  void loadDomains(e.target.value);
                }}
                placeholder="Filter hostname..."
                className="min-h-[36px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-1.5 pl-8 pr-3 font-mono text-xs text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadDomains(searchTerm)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
            >
              <RefreshCw className={cn('size-3', loadingDomains && 'animate-spin')} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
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
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {domains.map((d) => {
                const isSelected = selectedHost === d.hostname;
                return (
                  <tr
                    key={d.hostname}
                    onClick={() => setSelectedHost(d.hostname)}
                    className={cn(
                      'cursor-pointer transition-colors hover:bg-[#F7F7F7]',
                      isSelected && 'bg-[#F7F7F7]'
                    )}
                  >
                    <td className="py-3 font-semibold">{d.hostname}</td>
                    <td className="py-3 tabular-nums">{d.totalRequests}</td>
                    <td className="py-3 tabular-nums">{Math.round(d.successRate * 100)}%</td>
                    <td className="py-3 tabular-nums text-[#6B7280]">
                      {d.avgLatencyMs} / {d.p95LatencyMs} ms
                    </td>
                    <td className="py-3 tabular-nums">{d.avgQualityScore}/100</td>
                    <td className="py-3 tabular-nums">
                      {d.confidence.toFixed(2)} ({d.confidenceLabel})
                    </td>
                    <td className="py-3 text-[#6B7280]">
                      {d.capabilitiesSummary.verified.length > 0
                        ? d.capabilitiesSummary.verified.join(', ')
                        : 'none'}
                    </td>
                  </tr>
                );
              })}
              {domains.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6B7280]">
                    No domain profiles observed yet. Run a retrieval in the Playground or run Discovery above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Domain Detail Inspector */}
      {selectedHost && domainDetail && (
        <div className="space-y-6 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAEAEA] pb-4">
            <div>
              <h4 className="font-display text-base font-semibold text-[#111111]">
                {domainDetail.hostname}
              </h4>
              <p className="text-xs text-[#6B7280]">
                Observed domain capabilities, path-pattern telemetry, freshness profile, and strategy advice.
              </p>
            </div>
            {loadingDetail && (
              <span className="font-mono text-xs text-[#6B7280]">Updating...</span>
            )}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="flex items-center gap-1.5 text-[#6B7280]">
                <Activity className="size-3.5" />
                <span>Reliability</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
                {domainDetail.reliability.totalRequests > 0
                  ? `${Math.round(domainDetail.reliability.successRate * 100)}% (${domainDetail.reliability.successCount}/${domainDetail.reliability.totalRequests})`
                  : 'No retrievals yet'}
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="flex items-center gap-1.5 text-[#6B7280]">
                <ShieldCheck className="size-3.5" />
                <span>Confidence</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
                {domainDetail.reliability.confidence.toFixed(2)} ·{' '}
                {domainDetail.reliability.confidenceLabel}
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="flex items-center gap-1.5 text-[#6B7280]">
                <Clock className="size-3.5" />
                <span>Freshness Cadence</span>
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-[#111111]">
                {formatDuration(domainDetail.freshness.estimatedUpdateIntervalSec)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7280]">
                {domainDetail.freshness.freshnessStatus} · 304 hits:{' '}
                {domainDetail.freshness.revalidation304Count}
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5">
              <div className="flex items-center gap-1.5 text-[#6B7280]">
                <Sparkles className="size-3.5" />
                <span>Recommended Layer</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[#111111]">
                {domainDetail.recommendation.recommendedLayer}
              </div>
              <div className="mt-0.5 text-[11px] text-[#6B7280]">
                {domainDetail.recommendation.matchedScope}
              </div>
            </div>
          </div>

          {/* Capabilities & Evidence */}
          <div>
            <h5 className="font-mono text-xs uppercase tracking-wider text-[#6B7280]">
              Discovered Capabilities &amp; Evidence
            </h5>
            <div className="mt-3 overflow-x-auto rounded-xl border border-[#EAEAEA]">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-[#EAEAEA] bg-[#F7F7F7] text-[#6B7280] uppercase">
                  <tr>
                    <th className="p-3 font-medium">Type</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Scope</th>
                    <th className="p-3 font-medium">Target URL</th>
                    <th className="p-3 font-medium">Evidence / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
                  {(domainDetail.capabilities || []).map((cap: any) => (
                    <tr key={cap.capabilityId}>
                      <td className="p-3 font-semibold">{cap.capabilityType}</td>
                      <td className="p-3">
                        <span className="inline-flex items-center gap-1.5">
                          {renderCapIcon(cap.status)}
                          <span>{cap.status}</span>
                        </span>
                      </td>
                      <td className="p-3 text-[#6B7280]">{cap.pathPattern}</td>
                      <td className="max-w-[240px] truncate p-3">{cap.targetUrl}</td>
                      <td className="p-3 text-[#6B7280]">
                        {cap.failureReason ||
                          cap.evidence?.[0]?.matchedSignal ||
                          `HTTP ${cap.httpStatus ?? '—'}`}
                      </td>
                    </tr>
                  ))}
                  {(!domainDetail.capabilities || domainDetail.capabilities.length === 0) && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-[#6B7280]">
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
            <h5 className="font-mono text-xs uppercase tracking-wider text-[#6B7280]">
              Path-Pattern Intelligence
            </h5>
            <div className="mt-3 overflow-x-auto rounded-xl border border-[#EAEAEA]">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-[#EAEAEA] bg-[#F7F7F7] text-[#6B7280] uppercase">
                  <tr>
                    <th className="p-3 font-medium">Path Pattern</th>
                    <th className="p-3 font-medium">Samples</th>
                    <th className="p-3 font-medium">Success</th>
                    <th className="p-3 font-medium">Avg / P95</th>
                    <th className="p-3 font-medium">Quality</th>
                    <th className="p-3 font-medium">Browser Escalations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
                  {(domainDetail.pathProfiles || []).map((pp: any) => (
                    <tr key={pp.pathPattern}>
                      <td className="p-3 font-semibold">{pp.pathPattern}</td>
                      <td className="p-3 tabular-nums">{pp.sampleCount}</td>
                      <td className="p-3 tabular-nums">
                        {pp.successCount}/{pp.sampleCount}
                      </td>
                      <td className="p-3 tabular-nums text-[#6B7280]">
                        {pp.avgLatencyMs} / {pp.p95LatencyMs} ms
                      </td>
                      <td className="p-3 tabular-nums">{pp.avgQualityScore}/100</td>
                      <td className="p-3 tabular-nums">{pp.browserEscalationCount}</td>
                    </tr>
                  ))}
                  {(!domainDetail.pathProfiles || domainDetail.pathProfiles.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-[#6B7280]">
                        No path-level retrievals observed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recommendation-Only Strategy Tester */}
          <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
            <h5 className="font-mono text-xs uppercase tracking-wider text-[#6B7280]">
              Advisory Strategy Inspector (Does Not Alter Routing)
            </h5>
            <form onSubmit={handleRecommend} className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                type="url"
                required
                value={recUrl}
                onChange={(e) => setRecUrl(e.target.value)}
                placeholder={`https://${domainDetail.hostname}/docs/quickstart`}
                className="min-h-[40px] flex-1 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
              />
              <select
                value={recPolicy}
                onChange={(e) => setRecPolicy(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
              >
                <option value="balanced">balanced</option>
                <option value="lowest_cost">lowest_cost</option>
                <option value="lowest_latency">lowest_latency</option>
                <option value="max_freshness">max_freshness</option>
              </select>
              <button
                type="submit"
                disabled={recLoading}
                className="min-h-[40px] rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-[#FFFFFF] hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {recLoading ? 'Evaluating...' : 'Evaluate URL'}
              </button>
            </form>

            {(() => {
              const activeRec = recResult?.recommendation || domainDetail.recommendation;
              const elig = activeRec?.eligibility;
              return (
                <div className="mt-4 space-y-3 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#111111]">
                      Suggested: {activeRec.recommendedLayer} ({activeRec.recommendedTier})
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="rounded-md border border-[#EAEAEA] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#111111]">
                        Maturity: {elig?.maturityState ?? 'insufficient'}
                      </span>
                      <span className="text-[#6B7280]">
                        Confidence: {activeRec.confidence.toFixed(2)}
                      </span>
                    </span>
                  </div>

                  {elig && (
                    <div className="grid grid-cols-2 gap-2 border-t border-[#EAEAEA] pt-2 text-[#6B7280] sm:grid-cols-4">
                      <div>
                        Samples: <span className="text-[#111111]">{elig.sampleCount}</span>
                      </div>
                      <div>
                        Success:{' '}
                        <span className="text-[#111111]">
                          {Math.round(elig.successRate * 100)}%
                        </span>
                      </div>
                      <div>
                        Span: <span className="text-[#111111]">{elig.spanHours}h</span>
                      </div>
                      <div>
                        Failures:{' '}
                        <span className="text-[#111111]">{elig.consecutiveFailures}</span>
                      </div>
                    </div>
                  )}

                  {elig?.suspensionReason && (
                    <div className="rounded-lg border border-[#111111]/25 bg-[#FFFFFF] p-2.5 text-[#111111]">
                      Suspension / Expiry Reason: {elig.suspensionReason}
                    </div>
                  )}

                  {activeRec.preferredSourceUrl && (
                    <div className="text-[#111111]">
                      Preferred Source: {activeRec.preferredSourceUrl}
                    </div>
                  )}
                  <ul className="list-disc space-y-1 pl-4 text-[#6B7280]">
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
