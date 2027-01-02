import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Send, TrendingUp } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { DataTable, PageHero, SectionBand, StatCard } from '@/src/components/shared/page';
import { apiRequest } from '@/src/lib/apiClient';

interface PlatformAnalyticsSummary {
  days: number;
  generatedAt: string;
  weeklyActiveTenants: number;
  medianTimeToFirstValueMinutes: number | null;
  funnel: Array<{
    step: string;
    label: string;
    count: number;
    conversionFromPreviousPct: number;
    conversionFromSignupPct: number;
  }>;
  tierSplit: Array<{ layer: string; count: number; pct: number }>;
  topFeatures: Array<{ event: string; count: number }>;
  referralsCount: number;
  publicPageviews: {
    total: number;
    topPaths: Array<{ path: string; count: number }>;
    topReferrers: Array<{ referrer: string; count: number }>;
  };
}

interface WaitlistEntry {
  entryId: string;
  email: string;
  position: number;
  status: 'waiting' | 'invited' | 'joined';
  workload: string | null;
  referralCode: string | null;
  createdAt: string;
}

export function PlatformAnalyticsSection() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<PlatformAnalyticsSummary | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [waitlistEnabled, setWaitlistEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [invitingId, setInvitingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [analyticsRes, waitlistRes] = await Promise.all([
        apiRequest<PlatformAnalyticsSummary>(`/api/admin/platform-analytics?days=${days}`),
        apiRequest<{ waitlistEnabled: boolean; entries: WaitlistEntry[] }>('/api/admin/waitlist'),
      ]);
      setData(analyticsRes);
      setWaitlistEnabled(Boolean(waitlistRes.waitlistEnabled));
      setWaitlist(waitlistRes.entries || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Platform Analytics requires administrator privileges. Sign in with an admin account or retry.'
      );
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInvite = async (entry: WaitlistEntry) => {
    setInvitingId(entry.entryId);
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; inviteUrl: string; emailSent: boolean }>(
        `/api/admin/waitlist/${encodeURIComponent(entry.entryId)}/invite`,
        { method: 'POST' }
      );
      setNotice(
        res.emailSent
          ? `Invite emailed to ${entry.email} (valid 24 hours, single use).`
          : `Single-use invite generated for ${entry.email}. Copy link: ${res.inviteUrl}`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send waitlist invite. Try again.');
    } finally {
      setInvitingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="light"
        eyebrow="Admin · Growth & Operations"
        title="Platform Analytics"
        subline="First-party activation funnel, tier margin split, median time-to-first-value, cookie-free public traffic, and waitlist invites."
        actions={
          <div className="flex items-center gap-2">
            <select
              aria-label="Analytics time range"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-9 rounded-none border border-oz-line bg-oz-white px-3 font-mono text-xs text-oz-ink"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadData()}
              disabled={loading}
              className="min-h-[36px] rounded-none border-oz-ink cursor-pointer"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      {error && (
        <div role="alert" className="rounded-none border border-red-300 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-none border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 break-all">
          {notice}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-none border border-oz-line bg-oz-white" />
          ))}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Weekly Active Tenants"
              value={data.weeklyActiveTenants.toLocaleString()}
              detail="Distinct workspaces active in 7d"
            />
            <StatCard
              label="Median Time-to-First-Value"
              value={
                data.medianTimeToFirstValueMinutes !== null
                  ? `${data.medianTimeToFirstValueMinutes} min`
                  : '—'
              }
              detail="Signup to first successful API call"
            />
            <StatCard
              label="Public Pageviews"
              value={data.publicPageviews.total.toLocaleString()}
              detail={`Cookie-free (${data.days}d window)`}
            />
            <StatCard
              label="Referred Signups"
              value={data.referralsCount.toLocaleString()}
              detail="Attributed via ?ref= links"
            />
          </div>

          <SectionBand
            eyebrow="Conversion"
            title="Activation Funnel"
            description="Aggregate tenant progression with zero PII beyond workspace IDs."
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
              {data.funnel.map((step, idx) => (
                <div
                  key={step.step}
                  className="rounded-none border border-oz-line bg-oz-white p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    <span>Step {idx + 1}</span>
                    {idx > 0 && <span className="text-oz-indigo font-semibold">{step.conversionFromPreviousPct}%</span>}
                  </div>
                  <div className="text-xs font-semibold text-oz-ink">{step.label}</div>
                  <div className="font-mono text-2xl font-semibold text-oz-ink tabular-nums">
                    {step.count.toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] text-oz-muted">
                    {step.conversionFromSignupPct}% of signups
                  </div>
                </div>
              ))}
            </div>
          </SectionBand>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <DataTable
              eyebrow="Margin Report"
              title="Retrieval Volume by Tier"
              count={data.tierSplit.length}
            >
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-oz-line bg-oz-mist/50 text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Tier</th>
                    <th className="px-4 py-2.5 text-right">Requests</th>
                    <th className="px-4 py-2.5 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {data.tierSplit.map((t) => (
                    <tr key={t.layer}>
                      <td className="px-4 py-2.5 font-semibold text-oz-ink">{t.layer}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{t.count.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-oz-indigo font-semibold">{t.pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTable>

            <DataTable
              eyebrow="Adoption"
              title="Top Features by Event Count"
              count={data.topFeatures.length}
            >
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-oz-line bg-oz-mist/50 text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Event</th>
                    <th className="px-4 py-2.5 text-right">Count</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {data.topFeatures.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="px-4 py-6 text-center text-oz-muted">
                        No funnel events recorded in this window yet.
                      </td>
                    </tr>
                  ) : (
                    data.topFeatures.map((f) => (
                      <tr key={f.event}>
                        <td className="px-4 py-2.5 text-oz-ink flex items-center gap-2">
                          <TrendingUp className="size-3.5 text-oz-indigo" aria-hidden="true" />
                          <span>{f.event}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{f.count.toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </DataTable>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <DataTable
              eyebrow="Public Traffic"
              title="Top Landing & Docs Pages"
              count={data.publicPageviews.topPaths.length}
            >
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-oz-line bg-oz-mist/50 text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Path</th>
                    <th className="px-4 py-2.5 text-right">Views</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {data.publicPageviews.topPaths.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="px-4 py-6 text-center text-oz-muted">
                        No public pageviews recorded yet.
                      </td>
                    </tr>
                  ) : (
                    data.publicPageviews.topPaths.map((p) => (
                      <tr key={p.path}>
                        <td className="px-4 py-2.5 text-oz-ink">{p.path}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{p.count.toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </DataTable>

            <DataTable
              eyebrow="Referrers"
              title="Top External Referrers"
              count={data.publicPageviews.topReferrers.length}
            >
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-oz-line bg-oz-mist/50 text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5 text-right">Visits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {data.publicPageviews.topReferrers.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="px-4 py-6 text-center text-oz-muted">
                        No external referrers recorded yet.
                      </td>
                    </tr>
                  ) : (
                    data.publicPageviews.topReferrers.map((r) => (
                      <tr key={r.referrer}>
                        <td className="px-4 py-2.5 text-oz-ink">{r.referrer}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{r.count.toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </DataTable>
          </div>

          <DataTable
            eyebrow={waitlistEnabled ? 'Waitlist Mode Active' : 'Waitlist Mode Off'}
            title="Waitlist Queue & Invites"
            count={waitlist.length}
          >
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-oz-line bg-oz-mist/50 text-[10px] uppercase tracking-wider text-oz-muted">
                <tr>
                  <th className="px-4 py-2.5">#</th>
                  <th className="px-4 py-2.5">Email</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Ref</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-oz-line">
                {waitlist.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-oz-muted">
                      No waitlist entries yet.
                    </td>
                  </tr>
                ) : (
                  waitlist.map((entry) => (
                    <tr key={entry.entryId}>
                      <td className="px-4 py-2.5 tabular-nums">#{entry.position}</td>
                      <td className="px-4 py-2.5 text-oz-ink">{entry.email}</td>
                      <td className="px-4 py-2.5 uppercase text-[10px] font-semibold text-oz-indigo">
                        {entry.status}
                      </td>
                      <td className="px-4 py-2.5 text-oz-muted">{entry.referralCode || '—'}</td>
                      <td className="px-4 py-2.5 text-right">
                        {entry.status !== 'joined' ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={invitingId === entry.entryId}
                            onClick={() => void handleInvite(entry)}
                            className="h-8 rounded-none border-oz-ink text-[11px] cursor-pointer"
                          >
                            <Send className="size-3" />
                            <span>{entry.status === 'invited' ? 'Resend Invite' : 'Send Invite'}</span>
                          </Button>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Joined</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </DataTable>
        </>
      ) : null}
    </div>
  );
}
