import {useState} from 'react';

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
    description: 'Documentation sites, Wikipedia, blogs, PDFs, and knowledge bases.',
    feedShare: 0.25,
    httpShare: 0.65,
    browserShare: 0.1,
  },
  {
    id: 'monitoring',
    label: 'News & Feed Monitoring',
    description: 'RSS/Atom feeds, press rooms, changelogs, and public JSON APIs.',
    feedShare: 0.55,
    httpShare: 0.37,
    browserShare: 0.08,
  },
  {
    id: 'commerce',
    label: 'Product & Dynamic Apps',
    description: 'Mixed SaaS dashboards, storefront pages, and client-rendered portals.',
    feedShare: 0.18,
    httpShare: 0.48,
    browserShare: 0.34,
  },
  {
    id: 'balanced',
    label: 'General Agent Mix',
    description: 'Balanced cross-web traffic across static, feed, and interactive sites.',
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
  const [volumeIdx, setVolumeIdx] = useState(3); // 500,000 requests/mo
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

  // Estimate Chromium browser seconds avoided (~1.6s per avoided browser launch)
  const avoidedBrowserCalls = feedReqs + httpReqs;
  const browserHoursSaved = Math.round((avoidedBrowserCalls * 1.6) / 3600);
  const avgOriginZeroLatencyMs = Math.round(
    profile.feedShare * 48 + profile.httpShare * 145 + profile.browserShare * 1420
  );

  return (
    <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left Controls */}
        <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-zinc-200 p-6 sm:p-8">
          <h3 className="font-display text-xl font-semibold text-zinc-950">
            Estimate your monthly compute savings
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-zinc-600">
            Adjust your monthly retrieval volume and workload mix to see how much headless browser
            compute OriginZero eliminates.
          </p>

          {/* Volume Slider */}
          <div className="mt-7">
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="volume-slider" className="text-xs font-medium text-zinc-700">
                Monthly agent web requests
              </label>
              <span className="font-mono text-lg font-semibold tabular-nums text-zinc-950">
                {formatNumber(monthlyRequests)} / mo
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
              className="mt-3 w-full accent-[#1D4ED8] cursor-pointer"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[11px] tabular-nums text-zinc-400">
              <span>50k</span>
              <span>250k</span>
              <span>1M</span>
              <span>5M</span>
            </div>
          </div>

          {/* Workload Selector */}
          <div className="mt-7">
            <div className="text-xs font-medium text-zinc-700">Agent workload profile</div>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {WORKLOAD_PROFILES.map((item) => {
                const active = item.id === profileId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProfileId(item.id)}
                    className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-150 ${
                      active
                        ? 'border-[#1D4ED8] bg-blue-50/60 text-zinc-950'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
                    }`}
                  >
                    <div className="text-xs font-semibold">{item.label}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">
                      {Math.round((1 - item.browserShare) * 100)}% served without browser
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-zinc-500">{profile.description}</p>
          </div>
        </div>

        {/* Right Savings Output */}
        <div className="lg:col-span-6 bg-[#FAFAFA] p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-zinc-200 pb-5">
              <div>
                <div className="text-xs font-medium text-zinc-500">Projected monthly savings</div>
                <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-700 sm:text-4xl">
                  {formatCurrency(monthlySavings)}
                  <span className="ml-2 text-base font-medium text-zinc-600">
                    ({savingsPct}% less)
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-zinc-500">Browser runtime avoided</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-zinc-950">
                  {formatNumber(browserHoursSaved)} hrs / mo
                </div>
              </div>
            </div>

            {/* Side-by-side Spend Bars */}
            <div className="mt-6 space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-600">
                    Browser-Only Fleet (100% headless Chromium)
                  </span>
                  <span className="font-mono font-medium tabular-nums text-zinc-900">
                    {formatCurrency(browserOnlyCost)} / mo · ~1,650 ms avg
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full rounded-full bg-zinc-200 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-zinc-500" />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-950">
                    OriginZero Adaptive Routing
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-[#1D4ED8]">
                    {formatCurrency(originZeroCost)} / mo · {avgOriginZeroLatencyMs} ms avg
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full rounded-full bg-zinc-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200"
                    style={{width: `${Math.max(6, Math.round((originZeroCost / browserOnlyCost) * 100))}%`}}
                  />
                </div>
              </div>
            </div>

            {/* Tier Distribution Table */}
            <div className="mt-7 border-t border-zinc-200 pt-5">
              <div className="text-xs font-semibold text-zinc-700">
                Execution routing breakdown
              </div>
              <div className="mt-3 divide-y divide-zinc-200 text-xs">
                <div className="flex items-center justify-between py-2">
                  <span className="text-zinc-600">
                    Tier 1 · Structured Feeds & Edge Cache ({Math.round(profile.feedShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-zinc-900">
                    {formatNumber(feedReqs)} req · {formatCurrency((feedReqs / 1000) * TIER_1_RATE_PER_1K)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-zinc-600">
                    Tier 2 · Direct HTTP + Parser ({Math.round(profile.httpShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-zinc-900">
                    {formatNumber(httpReqs)} req · {formatCurrency((httpReqs / 1000) * TIER_2_RATE_PER_1K)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-zinc-600">
                    Tier 3 · Managed Browser Fallback ({Math.round(profile.browserShare * 100)}%)
                  </span>
                  <span className="font-mono tabular-nums text-zinc-900">
                    {formatNumber(browserReqs)} req · {formatCurrency((browserReqs / 1000) * TIER_3_RATE_PER_1K)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-zinc-200 flex items-center justify-between gap-4 text-xs text-zinc-500">
            <span>No Chromium idle pools to maintain</span>
            <a
              href="#access"
              className="whitespace-nowrap shrink-0 font-semibold text-[#1D4ED8] hover:underline underline-offset-4"
            >
              Lock in early pricing
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
