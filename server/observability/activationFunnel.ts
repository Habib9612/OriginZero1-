/**
 * OriginZero Phase 8 — Privacy-Safe Activation Funnel.
 *
 * Tracks milestone progression ONLY (no content, URLs, emails, or PII):
 *   signup -> first_api_key -> first_retrieval -> first_watch -> first_dataset -> first_finetune
 *
 * Dual-driver parity: works identically on SQLite (persistentDb.db) and
 * PostgreSQL (getPostgresAdapter().query). Strictly idempotent via composite
 * PRIMARY KEY (tenant_id, event_name).
 */
import {getActiveDatabaseDriver, getPostgresAdapter} from '../db/index.ts';
import {persistentDb} from '../db/persistentDb.ts';

export const FUNNEL_STEPS = [
  'signup',
  'first_api_key',
  'first_retrieval',
  'first_watch',
  'first_dataset',
  'first_finetune',
] as const;

export type FunnelEventName = (typeof FUNNEL_STEPS)[number];

export interface FunnelStepMetric {
  step: FunnelEventName;
  count: number;
  conversionFromSignupPct: number;
  conversionFromPreviousPct: number;
}

export interface FunnelSummary {
  product: 'console' | 'studio' | 'all';
  totalTenantsWithEvents: number;
  generatedAt: string;
  steps: FunnelStepMetric[];
}

const VALID_STEPS = new Set<string>(FUNNEL_STEPS);
let sqliteSchemaInitialized = false;

function ensureSqliteTable(): void {
  if (sqliteSchemaInitialized) return;
  const db = (persistentDb as unknown as {db: {exec: (sql: string) => void}}).db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS activation_events (
      tenant_id TEXT NOT NULL,
      event_name TEXT NOT NULL CHECK (
        event_name IN (
          'signup',
          'first_api_key',
          'first_retrieval',
          'first_watch',
          'first_dataset',
          'first_finetune'
        )
      ),
      created_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, event_name)
    );
    CREATE INDEX IF NOT EXISTS idx_activation_events_name ON activation_events(event_name);
    CREATE INDEX IF NOT EXISTS idx_activation_events_created_at ON activation_events(created_at);
  `);
  sqliteSchemaInitialized = true;
}

/**
 * Records a privacy-safe milestone event. Strictly idempotent: repeats for the
 * same (tenantId, eventName) are ignored and return `false`.
 */
export async function recordFunnelEvent(
  tenantId: string,
  eventName: FunnelEventName,
  tsIso = new Date().toISOString()
): Promise<boolean> {
  const safeTenantId = tenantId.trim();
  if (!safeTenantId || !VALID_STEPS.has(eventName)) {
    return false;
  }

  try {
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return false;
      const res = await pg.executeQuery(
        `INSERT INTO activation_events (tenant_id, event_name, created_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, event_name) DO NOTHING`,
        [safeTenantId, eventName, tsIso]
      );
      return (res.rowCount ?? 0) > 0;
    }

    ensureSqliteTable();
    const db = (
      persistentDb as unknown as {
        db: {prepare: (sql: string) => {run: (...args: unknown[]) => {changes: number}}};
      }
    ).db;
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO activation_events (tenant_id, event_name, created_at)
         VALUES (?, ?, ?)`
      )
      .run(safeTenantId, eventName, tsIso);
    return res.changes > 0;
  } catch {
    return false;
  }
}

export function fireAndForgetFunnelEvent(tenantId: string | null | undefined, eventName: FunnelEventName): void {
  if (!tenantId || !tenantId.trim()) return;
  void recordFunnelEvent(tenantId, eventName).catch(() => {});
}

export async function getFunnelSummary(
  product: 'console' | 'studio' | 'all' = 'all'
): Promise<FunnelSummary> {
  const counts = new Map<FunnelEventName, number>();
  for (const step of FUNNEL_STEPS) {
    counts.set(step, 0);
  }
  let totalTenantsWithEvents = 0;

  if (getActiveDatabaseDriver() === 'postgres') {
    const pg = getPostgresAdapter();
    if (pg) {
      const rows = await pg.executeQuery(
        `SELECT event_name, COUNT(*)::int AS cnt FROM activation_events GROUP BY event_name`
      );
      for (const r of rows.rows as Array<{event_name: string; cnt: number}>) {
        if (VALID_STEPS.has(r.event_name)) {
          counts.set(r.event_name as FunnelEventName, Number(r.cnt ?? 0));
        }
      }
      const totalRes = await pg.executeQuery(
        `SELECT COUNT(DISTINCT tenant_id)::int AS cnt FROM activation_events`
      );
      totalTenantsWithEvents = Number((totalRes.rows[0] as {cnt?: number} | undefined)?.cnt ?? 0);
    }
  } else {
    ensureSqliteTable();
    const db = (
      persistentDb as unknown as {
        db: {prepare: (sql: string) => {all: () => unknown[]; get: () => unknown}};
      }
    ).db;
    const rows = db
      .prepare(`SELECT event_name, COUNT(*) AS cnt FROM activation_events GROUP BY event_name`)
      .all() as Array<{event_name: string; cnt: number}>;
    for (const r of rows) {
      if (VALID_STEPS.has(r.event_name)) {
        counts.set(r.event_name as FunnelEventName, Number(r.cnt ?? 0));
      }
    }
    const totalRow = db
      .prepare(`SELECT COUNT(DISTINCT tenant_id) AS cnt FROM activation_events`)
      .get() as {cnt?: number} | undefined;
    totalTenantsWithEvents = Number(totalRow?.cnt ?? 0);
  }

  const orderedSteps: FunnelEventName[] =
    product === 'console'
      ? ['signup', 'first_api_key', 'first_retrieval', 'first_watch']
      : product === 'studio'
        ? ['signup', 'first_api_key', 'first_dataset', 'first_finetune']
        : [...FUNNEL_STEPS];

  const signupCount = counts.get('signup') ?? 0;
  let prevCount = signupCount;

  const steps: FunnelStepMetric[] = orderedSteps.map((step, idx) => {
    const count = counts.get(step) ?? 0;
    const conversionFromSignupPct =
      signupCount > 0 ? Math.round((count / signupCount) * 1000) / 10 : count > 0 ? 100 : 0;
    const conversionFromPreviousPct =
      idx === 0
        ? 100
        : prevCount > 0
          ? Math.round((count / prevCount) * 1000) / 10
          : 0;
    prevCount = count;
    return {
      step,
      count,
      conversionFromSignupPct,
      conversionFromPreviousPct,
    };
  });

  return {
    product,
    totalTenantsWithEvents,
    generatedAt: new Date().toISOString(),
    steps,
  };
}
