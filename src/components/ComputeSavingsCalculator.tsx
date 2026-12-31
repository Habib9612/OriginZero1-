import { useState } from 'react';
import { cn } from '@/src/lib/utils';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

interface WorkloadProfile {
  id: string;
  label: string;
  description: string;
  feedShare: number;
  httpShare: number;
  browserShare: number;
}

const WORKLOAD_PROFILES: WorkloadProfile[] = [
  {
    id: 'research',
    label: 'Research & Docs Agents',
    description: 'Documentation sites, Wikipedia, technical blogs, and knowledge bases.',
    feedShare: 0.25,
    httpShare: 0.65,
    browserShare: 0.1,
  },
  {
    id: 'monitoring',
    label: 'News & Feed Monitoring',
    description: 'RSS/Atom feeds, press releases, changelogs, and public JSON APIs.',
    feedShare: 0.55,
    httpShare: 0.37,
    browserShare: 0.08,
  },
  {
    id: 'commerce',
    label: 'Dynamic Web & Storefronts',
    description: 'Interactive SaaS dashboards, shopping portals, and client-rendered apps.',
    feedShare: 0.18,
    httpShare: 0.48,
    browserShare: 0.34,
  },
  {
    id: 'balanced',
    label: 'Balanced General Mix',
    description: 'Representative cross-web traffic across static, feed, and interactive domains.',
    feedShare: 0.32,
    httpShare: 0.53,
    browserShare: 0.15,
  },
];

const VOLUME_STEPS = [50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000];

const BROWSER_ONLY_RATE_PER_1K = 2.85;
const TIER_1_RATE_PER_1K = 0.12;
const TIER_2_RATE_PER_1K = 0.28;
const TIER_3_RATE_PER_1K = 2.40;

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amount >= 1000 ? 0 : 2,
  }).format(amount);
}

function formatNumber(val: number): string {
  return new Intl.NumberFormat('en-US').format(val);
}

export function ComputeSavingsCalculator() {
  const { navigate } = useCustomerAuth();
  const [volumeIdx, setVolumeIdx] = useState(3);
  const [profileId, setProfileId] = useState('balanced');

  const monthlyRequests = VOLUME_STEPS[volumeIdx];
  const profile = WORKLOAD_PROFILES.find((p) => p.id === profileId) ?? WORKLOAD_PROFILES[3];

  const feedReqs = Math.round(monthlyRequests * profile.feedShare);
  const httpReqs = Math.round(monthlyRequests * profile.httpShare);
  const browserReqs = monthlyRequests - feedReqs - httpReqs;

  const browserOnlyCost = (monthlyRequests / 1000) * BROWSER_ONLY_RATE_PER_1K;
  const originZeroCost =
    (feedReqs / 1000) * TIER_1_RATE_PER_1K +
    (httpReqs / 1000) * TIER_2_RATE_PER_1K +
    (browserReqs / 1000) * TIER_3_RATE_PER_1K;

  const monthlySavings = Math.max(0, browserOnlyCost - originZeroCost);
  const savingsPct = Math.round((monthlySavings / browserOnlyCost) * 100);
  const avoidedBrowserCalls = feedReqs + httpReqs;
  const browserHoursSaved = Math.round((avoidedBrowserCalls * 1.6) / 3600);
  const avgOriginZeroLatencyMs = Math.round(
    profile.feedShare * 48 + profile.httpShare * 145 + profile.browserShare * 1420
  );

  return (
    <div className="overflow-hidden rounded-none border border-border bg-card shadow-card">
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Controls */}
        <div className="border-b border-border p-6 sm:p-8 lg:col-span-6 lg:border-r lg:border-b-0">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-brand-accent">
            Compute Economics
          </p>
          <h3 className="mt-2 font-display text-xl font-semibold text-foreground">
            Model your monthly browser savings
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Adjust monthly retrieval volume and workload mix to estimate real browser compute avoided.
          </p>

          <div className="mt-7 rounded-none bg-secondary/80 p-4">
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="volume-slider" className="text-xs font-medium text-foreground">
                Monthly Agent Requests
              </label>
              <span className="font-mono text-lg font-semibold tabular-nums text-brand-accent">
                {formatNumber(monthlyRequests)}
              </span>
            </div>
            <input
              id="volume-slider"
              type="range"
              min={0}
              max={VOLUME_STEPS.length - 1}
              step={1}
              value={volumeIdx}
              onChange={(e) => setVolumeIdx(Number(e.target.value))}
              className="mt-4 h-1.5 w-full cursor-pointer rounded-none bg-border accent-brand-accent"
            />
            <div className="mt-2 flex justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
              <span>50k</span>
              <span>250k</span>
              <span>1M</span>
              <span>5M</span>
            </div>
          </div>

          <div className="mt-6">
            <p className="mb-2.5 text-xs font-medium text-foreground">Workload Profile</p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {WORKLOAD_PROFILES.map((item) => {
                const active = item.id === profileId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProfileId(item.id)}
                    className={cn(
                      'rounded-none border p-3.5 text-left transition-all duration-150 cursor-pointer',
                      active
                        ? 'border-brand-accent/60 bg-brand-accent/[0.05] ring-1 ring-brand-accent/25'
                        : 'border-border bg-card hover:bg-secondary/60'
                    )}
                  >
                    <div className="text-xs font-semibold text-foreground">{item.label}</div>
                    <div className="mt-1 font-mono text-[11px] font-medium text-brand-accent tabular-nums">
                      {Math.round((1 - item.browserShare) * 100)}% without browser
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{profile.description}</p>
          </div>
        </div>

        {/* Results */}
        <div className="flex flex-col justify-between bg-secondary/50 p-6 sm:p-8 lg:col-span-6">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-border pb-6">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                  Projected Monthly Savings
                </p>
                <div className="mt-2 flex items-baseline gap-2.5 font-mono text-3xl font-semibold tabular-nums text-foreground sm:text-4xl">
                  <span>{formatCurrency(monthlySavings)}</span>
                  <span className="text-sm font-semibold text-emerald-600">
                    Saved {savingsPct}% vs. always using a browser
                  </span>
                </div>
              </div>
              <div className="text-left sm:text-right">
                <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                  Browser Hours Avoided
                </p>
                <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {formatNumber(browserHoursSaved)} hrs/mo
                </p>
              </div>
            </div>

            <div className="mt-6 divide-y divide-border overflow-hidden rounded-none border border-border bg-card">
              <div className="p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">Browser-Only Fleet (100% real browser)</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {formatCurrency(browserOnlyCost)} / mo · ~1,650 ms
                  </span>
                </div>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                  <div className="h-full w-full rounded-full bg-slate-400" />
                </div>
              </div>

              <div className="bg-indigo-50/40 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">OriginZero Adaptive Routing</span>
                  <span className="font-mono font-semibold tabular-nums text-brand-accent">
                    {formatCurrency(originZeroCost)} / mo · {avgOriginZeroLatencyMs} ms
                  </span>
                </div>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-brand-accent transition-all duration-300"
                    style={{ width: `${Math.max(8, Math.round((originZeroCost / browserOnlyCost) * 100))}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="mt-6 border-t border-border pt-5">
              <p className="mb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Tier Allocation Breakdown
              </p>
              <div className="divide-y divide-border text-xs">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-muted-foreground">
                    Tier 1 · GHOST & Feeds ({Math.round(profile.feedShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-foreground">
                    {formatNumber(feedReqs)} req · {formatCurrency((feedReqs / 1000) * TIER_1_RATE_PER_1K)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-muted-foreground">
                    Tier 2 · Direct HTTP & EDGE ({Math.round(profile.httpShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-foreground">
                    {formatNumber(httpReqs)} req · {formatCurrency((httpReqs / 1000) * TIER_2_RATE_PER_1K)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-muted-foreground">
                    Tier 3 · LIVE browser ({Math.round(profile.browserShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-foreground">
                    {formatNumber(browserReqs)} req · {formatCurrency((browserReqs / 1000) * TIER_3_RATE_PER_1K)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground">
            <span className="font-mono">Zero idle browser pool seats</span>
            <a
              href="/#access"
              onClick={(e) => {
                e.preventDefault();
                navigate('/#access');
              }}
              className="font-medium text-brand-accent hover:underline"
            >
              Request Pilot Key →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
