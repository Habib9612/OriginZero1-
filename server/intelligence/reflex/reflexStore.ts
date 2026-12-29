/**
 * OriginZero Phase 6 — Reflex Store (`server/intelligence/reflex/reflexStore.ts`).
 * Dual SQLite / Postgres storage for learned resolution strategies keyed per tenant.
 */
import type {RetrievalLayer} from '../../types.ts';
import type {IntentShape} from './intentShape.ts';

export interface ReflexStrategyPayload {
  winningLayer: RetrievalLayer;
  tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  discoveryChannel: string | null;
  extractionMethod: string;
}

export interface ReflexStrategyRecord {
  strategyId: string;
  tenantId: string;
  intentShapeHash: string;
  domain: string;
  strategyJson: string;
  successCount: number;
  failureCount: number;
  avgLatencyMs: number;
  avgQuality: number;
  lastVerifiedAt: string;
  createdAt: string;
  updatedAt: string;
}

export class ReflexStore {
  constructor(private readonly getDatabaseInstance: () => any) {}

  private getDb() {
    return this.getDatabaseInstance();
  }

  async getReflex(tenantId: string, intentShapeHash: string): Promise<ReflexStrategyRecord | null> {
    const db = this.getDb();
    if (db.driver === 'postgres') {
      const res = await db.queryOne(
        `SELECT * FROM reflex_strategies WHERE tenant_id = $1 AND intent_shape_hash = $2`,
        [tenantId, intentShapeHash]
      );
      return res ? this.mapPostgresRow(res) : null;
    }
    const row = db.prepare(
      `SELECT * FROM reflex_strategies WHERE tenant_id = ? AND intent_shape_hash = ?`
    ).get(tenantId, intentShapeHash);
    return row ? this.mapSqliteRow(row) : null;
  }

  async recordReflexOutcome(input: {
    tenantId: string;
    shape: IntentShape;
    payload: ReflexStrategyPayload;
    success: boolean;
    quality: number;
    latencyMs: number;
  }): Promise<void> {
    const db = this.getDb();
    const nowIso = new Date().toISOString();
    const existing = await this.getReflex(input.tenantId, input.shape.intentHash);

    if (existing) {
      const successCount = existing.successCount + (input.success ? 1 : 0);
      const failureCount = existing.failureCount + (input.success ? 0 : 1);
      const totalSamples = successCount + failureCount;
      const avgLatencyMs = Math.round(
        (existing.avgLatencyMs * (totalSamples - 1) + input.latencyMs) / totalSamples
      );
      const avgQuality = Math.round(
        (existing.avgQuality * (totalSamples - 1) + input.quality) / totalSamples
      );
      const strategyJson = JSON.stringify(input.payload);

      if (db.driver === 'postgres') {
        await db.execute(
          `UPDATE reflex_strategies SET strategy_json = $1, success_count = $2, failure_count = $3, avg_latency_ms = $4, avg_quality = $5, last_verified_at = $6, updated_at = $6 WHERE tenant_id = $7 AND intent_shape_hash = $8`,
          [strategyJson, successCount, failureCount, avgLatencyMs, avgQuality, nowIso, input.tenantId, input.shape.intentHash]
        );
      } else {
        db.prepare(
          `UPDATE reflex_strategies SET strategy_json = ?, success_count = ?, failure_count = ?, avg_latency_ms = ?, avg_quality = ?, last_verified_at = ?, updated_at = ? WHERE tenant_id = ? AND intent_shape_hash = ?`
        ).run(strategyJson, successCount, failureCount, avgLatencyMs, avgQuality, nowIso, nowIso, input.tenantId, input.shape.intentHash);
      }
    } else {
      const strategyId = `rfx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const strategyJson = JSON.stringify(input.payload);
      const successCount = input.success ? 1 : 0;
      const failureCount = input.success ? 0 : 1;

      if (db.driver === 'postgres') {
        await db.execute(
          `INSERT INTO reflex_strategies (strategy_id, tenant_id, intent_shape_hash, domain, strategy_json, success_count, failure_count, avg_latency_ms, avg_quality, last_verified_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $10)`,
          [strategyId, input.tenantId, input.shape.intentHash, input.shape.domain, strategyJson, successCount, failureCount, Math.round(input.latencyMs), Math.round(input.quality), nowIso]
        );
      } else {
        db.prepare(
          `INSERT INTO reflex_strategies (strategy_id, tenant_id, intent_shape_hash, domain, strategy_json, success_count, failure_count, avg_latency_ms, avg_quality, last_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(strategyId, input.tenantId, input.shape.intentHash, input.shape.domain, strategyJson, successCount, failureCount, Math.round(input.latencyMs), Math.round(input.quality), nowIso, nowIso);
      }
    }
  }

  async listReflexes(tenantId: string, limit = 50): Promise<ReflexStrategyRecord[]> {
    const db = this.getDb();
    if (db.driver === 'postgres') {
      const res = await db.queryAll(
        `SELECT * FROM reflex_strategies WHERE tenant_id = $1 ORDER BY updated_at DESC LIMIT $2`,
        [tenantId, limit]
      );
      return res.map((r: any) => this.mapPostgresRow(r));
    }
    const rows = db.prepare(
      `SELECT * FROM reflex_strategies WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT ?`
    ).all(tenantId, limit);
    return rows.map((r: any) => this.mapSqliteRow(r));
  }

  private mapSqliteRow(r: any): ReflexStrategyRecord {
    return {
      strategyId: r.strategy_id,
      tenantId: r.tenant_id,
      intentShapeHash: r.intent_shape_hash,
      domain: r.domain,
      strategyJson: r.strategy_json,
      successCount: Number(r.success_count ?? 0),
      failureCount: Number(r.failure_count ?? 0),
      avgLatencyMs: Number(r.avg_latency_ms ?? 0),
      avgQuality: Number(r.avg_quality ?? 0),
      lastVerifiedAt: r.last_verified_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private mapPostgresRow(r: any): ReflexStrategyRecord {
    return {
      strategyId: r.strategy_id,
      tenantId: r.tenant_id,
      intentShapeHash: r.intent_shape_hash,
      domain: r.domain,
      strategyJson: r.strategy_json,
      successCount: Number(r.success_count ?? 0),
      failureCount: Number(r.failure_count ?? 0),
      avgLatencyMs: Number(r.avg_latency_ms ?? 0),
      avgQuality: Number(r.avg_quality ?? 0),
      lastVerifiedAt: r.last_verified_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }
}
