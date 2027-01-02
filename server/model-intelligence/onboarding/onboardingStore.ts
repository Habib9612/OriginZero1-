/**
 * OriginZero — Per-Tenant Onboarding Checklist Dual-Driver Store (SQLite & PostgreSQL).
 *
 * Persists completion timestamps and dismissal state per tenant so completed
 * steps stay checked even if resources are later deleted, and dismissed cards
 * remain hidden across sessions and devices.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {
  ONBOARDING_DISMISSED_KEY,
  ONBOARDING_ITEM_KEYS,
  type DismissOnboardingResponse,
  type OnboardingChecklistKey,
  type OnboardingItemState,
  type TenantOnboardingResponse,
} from './types.ts';

export const SQLITE_ONBOARDING_UP_SQL = `
CREATE TABLE IF NOT EXISTS tenant_onboarding (
  tenant_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  completed_at TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, item_key)
);
`;

const initializedSqliteConnections = new WeakSet<DatabaseSync>();

export function applySqliteOnboardingSchema(db: DatabaseSync): void {
  if (initializedSqliteConnections.has(db)) return;
  db.exec(SQLITE_ONBOARDING_UP_SQL);
  initializedSqliteConnections.add(db);
}

interface StoredRow {
  tenant_id: string;
  item_key: string;
  completed_at: string | null;
  dismissed: number;
}

interface ProofSpec {
  key: OnboardingChecklistKey;
  table: string;
  sqliteSql: string;
  postgresSql: string;
}

const AUTO_DETECT_PROOFS: ProofSpec[] = [
  {
    key: 'api_key',
    table: 'api_keys',
    sqliteSql: 'SELECT 1 AS found FROM api_keys WHERE tenant_id = ? AND is_revoked = 0 LIMIT 1',
    postgresSql: 'SELECT 1 AS found FROM api_keys WHERE tenant_id = $1 AND is_revoked = 0 LIMIT 1',
  },
  {
    key: 'first_retrieve',
    table: 'retrieval_history',
    sqliteSql: 'SELECT 1 AS found FROM retrieval_history WHERE tenant_id = ? LIMIT 1',
    postgresSql: 'SELECT 1 AS found FROM retrieval_history WHERE tenant_id = $1 LIMIT 1',
  },
  {
    key: 'first_document',
    table: 'mi_raw_artifacts',
    sqliteSql: "SELECT 1 AS found FROM mi_raw_artifacts WHERE tenant_id = ? AND status != 'deleted' LIMIT 1",
    postgresSql: "SELECT 1 AS found FROM mi_raw_artifacts WHERE tenant_id = $1 AND status != 'deleted' LIMIT 1",
  },
  {
    key: 'first_space',
    table: 'mi_knowledge_spaces',
    sqliteSql: "SELECT 1 AS found FROM mi_knowledge_spaces WHERE tenant_id = ? AND status != 'deleted' LIMIT 1",
    postgresSql: "SELECT 1 AS found FROM mi_knowledge_spaces WHERE tenant_id = $1 AND status != 'deleted' LIMIT 1",
  },
  {
    key: 'first_search',
    table: 'mi_retrieval_runs',
    sqliteSql: 'SELECT 1 AS found FROM mi_retrieval_runs WHERE tenant_id = ? LIMIT 1',
    postgresSql: 'SELECT 1 AS found FROM mi_retrieval_runs WHERE tenant_id = $1 LIMIT 1',
  },
];

export class OnboardingStore {
  private readonly sqliteOverride?: PersistentDatabase;
  private readonly postgresOverride?: PostgresDatabaseAdapter;

  constructor(options?: {
    sqliteDb?: PersistentDatabase;
    postgresAdapter?: PostgresDatabaseAdapter;
  }) {
    this.sqliteOverride = options?.sqliteDb;
    this.postgresOverride = options?.postgresAdapter;
  }

  private getPostgres(): PostgresDatabaseAdapter | null {
    if (this.sqliteOverride) return null;
    if (this.postgresOverride) return this.postgresOverride;
    const active = getDatabase();
    if (active.driver === 'postgres') {
      return getPostgresAdapter();
    }
    return null;
  }

  private getSqliteRaw(): DatabaseSync {
    const db = this.sqliteOverride ?? (getDatabase() as unknown as PersistentDatabase);
    const raw = db.getSqliteConnection();
    applySqliteOnboardingSchema(raw);
    return raw;
  }

  private hasSqliteTable(raw: DatabaseSync, tableName: string): boolean {
    const row = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
      .get(tableName) as {name?: string} | undefined;
    return Boolean(row?.name);
  }

  async getOnboardingState(tenantId: string): Promise<TenantOnboardingResponse> {
    const pg = this.getPostgres();
    if (pg) {
      return this.getOnboardingStatePostgres(pg, tenantId);
    }
    return this.getOnboardingStateSqlite(this.getSqliteRaw(), tenantId);
  }

  private getOnboardingStateSqlite(raw: DatabaseSync, tenantId: string): TenantOnboardingResponse {
    const existingRows = raw
      .prepare(
        'SELECT tenant_id, item_key, completed_at, dismissed FROM tenant_onboarding WHERE tenant_id = ?'
      )
      .all(tenantId) as unknown as StoredRow[];

    const byKey = new Map<string, StoredRow>();
    for (const row of existingRows) {
      byKey.set(String(row.item_key), row);
    }

    const now = new Date().toISOString();
    const insertStmt = raw.prepare(
      `INSERT INTO tenant_onboarding (tenant_id, item_key, completed_at, dismissed)
       VALUES (?, ?, ?, 0)
       ON CONFLICT (tenant_id, item_key) DO NOTHING`
    );

    for (const proof of AUTO_DETECT_PROOFS) {
      const existing = byKey.get(proof.key);
      if (existing?.completed_at) continue;
      if (!this.hasSqliteTable(raw, proof.table)) continue;
      try {
        const hit = raw.prepare(proof.sqliteSql).get(tenantId) as {found?: number} | undefined;
        if (hit?.found) {
          insertStmt.run(tenantId, proof.key, now);
          byKey.set(proof.key, {
            tenant_id: tenantId,
            item_key: proof.key,
            completed_at: now,
            dismissed: 0,
          });
        }
      } catch {
        // Optional table may not be initialized in minimal test setups
      }
    }

    return buildResponse(byKey);
  }

  private async getOnboardingStatePostgres(
    pg: PostgresDatabaseAdapter,
    tenantId: string
  ): Promise<TenantOnboardingResponse> {
    const existingRes = await pg.executeQuery<StoredRow>(
      'SELECT tenant_id, item_key, completed_at, dismissed FROM tenant_onboarding WHERE tenant_id = $1',
      [tenantId]
    );

    const byKey = new Map<string, StoredRow>();
    for (const row of existingRes.rows) {
      byKey.set(String(row.item_key), row);
    }

    const now = new Date().toISOString();
    for (const proof of AUTO_DETECT_PROOFS) {
      const existing = byKey.get(proof.key);
      if (existing?.completed_at) continue;
      try {
        const hit = await pg.executeQuery<{found?: number}>(proof.postgresSql, [tenantId]);
        if (hit.rows.length > 0) {
          await pg.executeQuery(
            `INSERT INTO tenant_onboarding (tenant_id, item_key, completed_at, dismissed)
             VALUES ($1, $2, $3, 0)
             ON CONFLICT (tenant_id, item_key) DO NOTHING`,
            [tenantId, proof.key, now]
          );
          byKey.set(proof.key, {
            tenant_id: tenantId,
            item_key: proof.key,
            completed_at: now,
            dismissed: 0,
          });
        }
      } catch {
        // Skip proof gracefully if table is absent in partial PostgreSQL schemas
      }
    }

    return buildResponse(byKey);
  }

  async dismissOnboarding(tenantId: string): Promise<DismissOnboardingResponse> {
    const now = new Date().toISOString();
    const pg = this.getPostgres();
    if (pg) {
      await pg.executeQuery(
        `INSERT INTO tenant_onboarding (tenant_id, item_key, completed_at, dismissed)
         VALUES ($1, $2, $3, 1)
         ON CONFLICT (tenant_id, item_key)
         DO UPDATE SET dismissed = 1, completed_at = COALESCE(tenant_onboarding.completed_at, EXCLUDED.completed_at)`,
        [tenantId, ONBOARDING_DISMISSED_KEY, now]
      );
      return {ok: true, dismissed: true, dismissedAt: now};
    }

    const raw = this.getSqliteRaw();
    raw
      .prepare(
        `INSERT INTO tenant_onboarding (tenant_id, item_key, completed_at, dismissed)
         VALUES (?, ?, ?, 1)
         ON CONFLICT (tenant_id, item_key)
         DO UPDATE SET dismissed = 1, completed_at = COALESCE(tenant_onboarding.completed_at, excluded.completed_at)`
      )
      .run(tenantId, ONBOARDING_DISMISSED_KEY, now);
    return {ok: true, dismissed: true, dismissedAt: now};
  }
}

function buildResponse(byKey: Map<string, StoredRow>): TenantOnboardingResponse {
  const dismissedRow = byKey.get(ONBOARDING_DISMISSED_KEY);
  const dismissed = Boolean(dismissedRow && Number(dismissedRow.dismissed) === 1);

  const items: OnboardingItemState[] = ONBOARDING_ITEM_KEYS.map((key) => {
    const row = byKey.get(key);
    const completedAt = row?.completed_at ? String(row.completed_at) : null;
    return {
      key,
      completed: Boolean(completedAt),
      completedAt,
    };
  });

  const completedCount = items.filter((item) => item.completed).length;
  const totalCount = items.length;

  return {
    dismissed,
    allComplete: completedCount === totalCount,
    completedCount,
    totalCount,
    items,
  };
}
