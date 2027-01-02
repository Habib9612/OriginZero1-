/**
 * OriginZero First-Party Product Analytics Store.
 *
 * Strictly privacy-respecting:
 * - Zero third-party trackers, zero cookies, zero IP/fingerprint storage
 * - Server-side events store only (event_id, tenant_id, event, timestamp, metadata_json)
 * - Public pageviews store only (pageview_id, path without query, referrer origin, timestamp)
 * - Dual SQLite + PostgreSQL parity
 */
import crypto from 'node:crypto';
import {getActiveDatabaseDriver, getDatabase, getPostgresAdapter} from '../db/index.ts';

export const ANALYTICS_EVENTS = [
  'signup',
  'email_verified',
  'api_key_created',
  'first_retrieve',
  'first_document',
  'first_space',
  'first_search',
  'first_finetune_job',
  'checklist_dismissed',
  'referral_signup',
] as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];

const VALID_EVENTS = new Set<string>(ANALYTICS_EVENTS);
const UNIQUE_PER_TENANT_EVENTS = new Set<string>([
  'signup',
  'email_verified',
  'first_retrieve',
  'first_document',
  'first_space',
  'first_search',
  'first_finetune_job',
  'checklist_dismissed',
]);

type SqliteLike = {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    all: (...args: unknown[]) => unknown[];
    get: (...args: unknown[]) => unknown;
    run: (...args: unknown[]) => {changes: number};
  };
};

let initializedSqliteDbs = new WeakSet<object>();

function getSqliteRaw(): SqliteLike {
  return (getDatabase() as unknown as {db: SqliteLike}).db;
}

function ensureSqliteTables(): void {
  const db = getSqliteRaw();
  if (initializedSqliteDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS analytics_events (
      event_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      event TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_analytics_events_tenant_event ON analytics_events(tenant_id, event);
    CREATE INDEX IF NOT EXISTS idx_analytics_events_event_ts ON analytics_events(event, timestamp);
    CREATE INDEX IF NOT EXISTS idx_analytics_events_ts ON analytics_events(timestamp);

    CREATE TABLE IF NOT EXISTS public_pageviews (
      pageview_id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      referrer TEXT,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_public_pageviews_ts ON public_pageviews(timestamp);
    CREATE INDEX IF NOT EXISTS idx_public_pageviews_path ON public_pageviews(path);
  `);
  initializedSqliteDbs.add(db);
}

export function resetAnalyticsSqliteCache(): void {
  initializedSqliteDbs = new WeakSet<object>();
}

const DISALLOWED_META_KEYS = /email|password|token|secret|key|prompt|content|body|url|phone|name|ip/i;

export function sanitizeAnalyticsMetadata(raw?: Record<string, unknown>): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  if (!raw || typeof raw !== 'object') return safe;
  for (const [k, v] of Object.entries(raw)) {
    if (DISALLOWED_META_KEYS.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) {
      safe[k.slice(0, 48)] = v;
    } else if (typeof v === 'boolean') {
      safe[k.slice(0, 48)] = v;
    } else if (typeof v === 'string') {
      safe[k.slice(0, 48)] = v.slice(0, 80);
    }
  }
  return safe;
}

export function sanitizePublicPath(rawPath: string): string {
  const trimmed = String(rawPath || '/').trim();
  const withoutQuery = trimmed.split('?')[0].split('#')[0];
  if (!withoutQuery.startsWith('/')) return '/';
  return withoutQuery.slice(0, 120) || '/';
}

export function sanitizeReferrerOrigin(rawReferrer: string | null | undefined): string | null {
  if (!rawReferrer || typeof rawReferrer !== 'string') return null;
  try {
    const parsed = new URL(rawReferrer.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.toLowerCase().slice(0, 120);
    }
  } catch {
    return null;
  }
  return null;
}

export async function recordAnalyticsEvent(
  tenantId: string,
  event: AnalyticsEventName,
  metadata?: Record<string, unknown>,
  timestampIso = new Date().toISOString(),
  options?: {enabled?: boolean}
): Promise<boolean> {
  if (options?.enabled === false) return false;
  const safeTenantId = tenantId.trim();
  if (!safeTenantId || !VALID_EVENTS.has(event)) return false;

  const metaJson = JSON.stringify(sanitizeAnalyticsMetadata(metadata));
  const eventId = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

  try {
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return false;
      if (UNIQUE_PER_TENANT_EVENTS.has(event)) {
        const exists = await pg.executeQuery(
          `SELECT 1 FROM analytics_events WHERE tenant_id = $1 AND event = $2 LIMIT 1`,
          [safeTenantId, event]
        );
        if (exists.rows.length > 0) return false;
      }
      await pg.executeQuery(
        `INSERT INTO analytics_events (event_id, tenant_id, event, timestamp, metadata_json)
         VALUES ($1, $2, $3, $4, $5)`,
        [eventId, safeTenantId, event, timestampIso, metaJson]
      );
      return true;
    }

    ensureSqliteTables();
    const db = getSqliteRaw();
    if (UNIQUE_PER_TENANT_EVENTS.has(event)) {
      const existing = db
        .prepare(`SELECT 1 AS hit FROM analytics_events WHERE tenant_id = ? AND event = ? LIMIT 1`)
        .get(safeTenantId, event);
      if (existing) return false;
    }
    db.prepare(
      `INSERT INTO analytics_events (event_id, tenant_id, event, timestamp, metadata_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run(eventId, safeTenantId, event, timestampIso, metaJson);
    return true;
  } catch {
    return false;
  }
}

export function fireAndForgetAnalyticsEvent(
  tenantId: string | null | undefined,
  event: AnalyticsEventName,
  metadata?: Record<string, unknown>,
  enabled = true
): void {
  if (!enabled || !tenantId || !tenantId.trim()) return;
  void recordAnalyticsEvent(tenantId, event, metadata, new Date().toISOString(), {enabled}).catch(() => {});
}

export async function recordPublicPageview(input: {
  path: string;
  referrer?: string | null;
  timestampIso?: string;
  enabled?: boolean;
}): Promise<boolean> {
  if (input.enabled === false) return false;
  const pageviewId = `pv_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
  const path = sanitizePublicPath(input.path);
  const referrer = sanitizeReferrerOrigin(input.referrer);
  const ts = input.timestampIso || new Date().toISOString();

  try {
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return false;
      await pg.executeQuery(
        `INSERT INTO public_pageviews (pageview_id, path, referrer, timestamp) VALUES ($1, $2, $3, $4)`,
        [pageviewId, path, referrer, ts]
      );
      return true;
    }
    ensureSqliteTables();
    getSqliteRaw()
      .prepare(`INSERT INTO public_pageviews (pageview_id, path, referrer, timestamp) VALUES (?, ?, ?, ?)`)
      .run(pageviewId, path, referrer, ts);
    return true;
  } catch {
    return false;
  }
}

export interface FounderAnalyticsSummary {
  days: number;
  generatedAt: string;
  weeklyActiveTenants: number;
  medianTimeToFirstValueMinutes: number | null;
  funnel: Array<{
    step: 'signup' | 'email_verified' | 'api_key_created' | 'first_retrieve' | 'first_search';
    label: string;
    count: number;
    conversionFromPreviousPct: number;
    conversionFromSignupPct: number;
  }>;
  tierSplit: Array<{
    layer: string;
    count: number;
    pct: number;
  }>;
  topFeatures: Array<{
    event: string;
    count: number;
  }>;
  referralsCount: number;
  publicPageviews: {
    total: number;
    topPaths: Array<{path: string; count: number}>;
    topReferrers: Array<{referrer: string; count: number}>;
  };
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return Math.round(raw * 10) / 10;
}

export async function getFounderAnalyticsSummary(days = 30): Promise<FounderAnalyticsSummary> {
  const safeDays = Math.min(365, Math.max(1, Math.trunc(days)));
  const sinceIso = new Date(Date.now() - safeDays * 86_400_000).toISOString();
  const weekAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();

  let eventRows: Array<{tenant_id: string; event: string; timestamp: string}> = [];
  let tierRows: Array<{layer: string; cnt: number}> = [];
  let pageviewRows: Array<{path: string; referrer: string | null}> = [];

  if (getActiveDatabaseDriver() === 'postgres') {
    const pg = getPostgresAdapter();
    if (pg) {
      const evRes = await pg.executeQuery(
        `SELECT tenant_id, event, timestamp FROM analytics_events WHERE timestamp >= $1`,
        [sinceIso]
      );
      eventRows = evRes.rows as Array<{tenant_id: string; event: string; timestamp: string}>;

      const tRes = await pg.executeQuery(
        `SELECT UPPER(COALESCE(layer, 'LITE')) AS layer, COUNT(*)::int AS cnt
         FROM retrieval_history WHERE timestamp >= $1 GROUP BY UPPER(COALESCE(layer, 'LITE'))`,
        [sinceIso]
      );
      tierRows = (tRes.rows as Array<{layer: string; cnt: number}>).map((r) => ({
        layer: String(r.layer),
        cnt: Number(r.cnt || 0),
      }));

      const pvRes = await pg.executeQuery(
        `SELECT path, referrer FROM public_pageviews WHERE timestamp >= $1`,
        [sinceIso]
      );
      pageviewRows = pvRes.rows as Array<{path: string; referrer: string | null}>;
    }
  } else {
    ensureSqliteTables();
    const db = getSqliteRaw();
    eventRows = db
      .prepare(`SELECT tenant_id, event, timestamp FROM analytics_events WHERE timestamp >= ?`)
      .all(sinceIso) as Array<{tenant_id: string; event: string; timestamp: string}>;

    try {
      tierRows = db
        .prepare(
          `SELECT UPPER(COALESCE(layer, 'LITE')) AS layer, COUNT(*) AS cnt
           FROM retrieval_history WHERE timestamp >= ? GROUP BY UPPER(COALESCE(layer, 'LITE'))`
        )
        .all(sinceIso) as Array<{layer: string; cnt: number}>;
    } catch {
      tierRows = [];
    }

    pageviewRows = db
      .prepare(`SELECT path, referrer FROM public_pageviews WHERE timestamp >= ?`)
      .all(sinceIso) as Array<{path: string; referrer: string | null}>;
  }

  const funnelOrder: Array<{
    step: 'signup' | 'email_verified' | 'api_key_created' | 'first_retrieve' | 'first_search';
    label: string;
  }> = [
    {step: 'signup', label: 'Signup'},
    {step: 'email_verified', label: 'Email verified'},
    {step: 'api_key_created', label: 'First API key'},
    {step: 'first_retrieve', label: 'First API call'},
    {step: 'first_search', label: 'First search'},
  ];

  const distinctTenantsByEvent = new Map<string, Set<string>>();
  const totalCountByEvent = new Map<string, number>();
  const weeklyActive = new Set<string>();
  const signupTsByTenant = new Map<string, number>();
  const firstCallTsByTenant = new Map<string, number>();

  for (const row of eventRows) {
    const tid = String(row.tenant_id);
    const ev = String(row.event);
    const tsMs = Date.parse(row.timestamp);

    if (!distinctTenantsByEvent.has(ev)) distinctTenantsByEvent.set(ev, new Set());
    distinctTenantsByEvent.get(ev)!.add(tid);
    totalCountByEvent.set(ev, (totalCountByEvent.get(ev) ?? 0) + 1);

    if (row.timestamp >= weekAgoIso) {
      weeklyActive.add(tid);
    }
    if (ev === 'signup' && Number.isFinite(tsMs)) {
      const prev = signupTsByTenant.get(tid);
      if (prev === undefined || tsMs < prev) signupTsByTenant.set(tid, tsMs);
    }
    if (ev === 'first_retrieve' && Number.isFinite(tsMs)) {
      const prev = firstCallTsByTenant.get(tid);
      if (prev === undefined || tsMs < prev) firstCallTsByTenant.set(tid, tsMs);
    }
  }

  const ttfvMinutes: number[] = [];
  for (const [tid, firstMs] of firstCallTsByTenant.entries()) {
    const signupMs = signupTsByTenant.get(tid);
    if (signupMs !== undefined && firstMs >= signupMs) {
      ttfvMinutes.push((firstMs - signupMs) / 60_000);
    }
  }

  const signupCount = distinctTenantsByEvent.get('signup')?.size ?? 0;
  let prevCount = signupCount;
  const funnel = funnelOrder.map((item, idx) => {
    const count = distinctTenantsByEvent.get(item.step)?.size ?? 0;
    const conversionFromSignupPct =
      signupCount > 0 ? Math.round((count / signupCount) * 1000) / 10 : count > 0 ? 100 : 0;
    const conversionFromPreviousPct =
      idx === 0 ? 100 : prevCount > 0 ? Math.round((count / prevCount) * 1000) / 10 : 0;
    prevCount = count;
    return {
      step: item.step,
      label: item.label,
      count,
      conversionFromPreviousPct,
      conversionFromSignupPct,
    };
  });

  const tierMap = new Map<string, number>([
    ['GHOST', 0],
    ['LITE', 0],
    ['EDGE', 0],
    ['LIVE', 0],
  ]);
  for (const row of tierRows) {
    const key = ['GHOST', 'LITE', 'EDGE', 'LIVE'].includes(row.layer) ? row.layer : 'LITE';
    tierMap.set(key, (tierMap.get(key) ?? 0) + Number(row.cnt || 0));
  }
  const tierTotal = Array.from(tierMap.values()).reduce((a, b) => a + b, 0);
  const tierSplit = Array.from(tierMap.entries()).map(([layer, count]) => ({
    layer,
    count,
    pct: tierTotal > 0 ? Math.round((count / tierTotal) * 1000) / 10 : 0,
  }));

  const topFeatures = Array.from(totalCountByEvent.entries())
    .map(([event, count]) => ({event, count}))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const pathCounts = new Map<string, number>();
  const refCounts = new Map<string, number>();
  for (const pv of pageviewRows) {
    pathCounts.set(pv.path, (pathCounts.get(pv.path) ?? 0) + 1);
    if (pv.referrer) {
      refCounts.set(pv.referrer, (refCounts.get(pv.referrer) ?? 0) + 1);
    }
  }

  return {
    days: safeDays,
    generatedAt: new Date().toISOString(),
    weeklyActiveTenants: weeklyActive.size,
    medianTimeToFirstValueMinutes: computeMedian(ttfvMinutes),
    funnel,
    tierSplit,
    topFeatures,
    referralsCount: totalCountByEvent.get('referral_signup') ?? 0,
    publicPageviews: {
      total: pageviewRows.length,
      topPaths: Array.from(pathCounts.entries())
        .map(([path, count]) => ({path, count}))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      topReferrers: Array.from(refCounts.entries())
        .map(([referrer, count]) => ({referrer, count}))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
    },
  };
}
