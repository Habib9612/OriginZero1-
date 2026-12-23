/**
 * OriginZero Model Intelligence — Vector Store Adapter & pgvector Backend.
 *
 * Feature-flagged via:
 *  - `ORIGINZERO_VECTOR_STORE=pgvector|legacy` (default: `legacy`)
 *  - `ORIGINZERO_VECTOR_DUAL_WRITE=true|false` (default: `false`)
 *
 * All pgvector queries are strictly parameterized and filtered by `tenant_id`
 * to prevent cross-tenant vector leakage. When PostgreSQL or the `vector`
 * extension is unavailable, PgVectorStore logs a structured warning and falls
 * back gracefully to the legacy JSON-embedding store without crashing.
 */
import crypto from 'node:crypto';
import {getActiveDatabaseDriver, getPostgresAdapter} from '../../db/index.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {logStructured} from '../../observability/telemetry.ts';

export type VectorStoreMode = 'legacy' | 'pgvector';

export interface VectorSearchHit {
  chunkId: string;
  score: number;
  distance: number;
}

export interface VectorStoreAdapter {
  readonly storeName: VectorStoreMode;
  isAvailable(): boolean;
  upsert(tenantId: string, chunkId: string, embedding: number[]): Promise<void>;
  search(tenantId: string, queryEmbedding: number[], topK: number): Promise<VectorSearchHit[]>;
}

export interface PgQueryResultLike {
  rows: Array<Record<string, unknown>>;
}

export type PgQueryFn = (sql: string, params?: unknown[]) => Promise<PgQueryResultLike>;

export function parseVectorStoreMode(env: NodeJS.ProcessEnv = process.env): VectorStoreMode {
  const raw = (env.ORIGINZERO_VECTOR_STORE ?? '').trim().toLowerCase();
  return raw === 'pgvector' ? 'pgvector' : 'legacy';
}

export function isVectorDualWriteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ORIGINZERO_VECTOR_DUAL_WRITE ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function resolveConfiguredVectorDimensions(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.ORIGINZERO_EMBEDDING_DIMENSIONS ?? 1536);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1536;
}

function assertNonEmptyTenantId(tenantId: string): string {
  const trimmed = String(tenantId ?? '').trim();
  if (!trimmed) {
    throw new Error('Vector store operation requires a non-empty tenantId.');
  }
  return trimmed;
}

function assertNonEmptyChunkId(chunkId: string): string {
  const trimmed = String(chunkId ?? '').trim();
  if (!trimmed) {
    throw new Error('Vector store operation requires a non-empty chunkId.');
  }
  return trimmed;
}

export function formatPgVectorLiteral(embedding: number[]): string {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new Error('Embedding vector must be a non-empty array of finite numbers.');
  }
  const parts: string[] = new Array(embedding.length);
  for (let i = 0; i < embedding.length; i++) {
    const value = Number(embedding[i]);
    if (!Number.isFinite(value)) {
      throw new Error(`Embedding vector contains non-finite value at index ${i}.`);
    }
    parts[i] = String(value);
  }
  return `[${parts.join(',')}]`;
}

export interface PgVectorAvailabilityResult {
  available: boolean;
  reason?: string;
}

export class PgVectorStore implements VectorStoreAdapter {
  readonly storeName: VectorStoreMode = 'pgvector';
  readonly dimensions: number;
  private readonly injectedQueryFn?: PgQueryFn;
  private readonly injectedPgAdapter?: PostgresDatabaseAdapter;
  private readonly driverOverride?: 'sqlite' | 'postgres';
  private available = false;
  private checked = false;
  private fallbackReason: string | null = null;

  constructor(
    options: {
      queryFn?: PgQueryFn;
      pgAdapter?: PostgresDatabaseAdapter;
      driverOverride?: 'sqlite' | 'postgres';
      dimensions?: number;
      /** For unit tests that supply a queryFn already verified to have pgvector. */
      assumeAvailable?: boolean;
    } = {}
  ) {
    this.injectedQueryFn = options.queryFn;
    this.injectedPgAdapter = options.pgAdapter;
    this.driverOverride = options.driverOverride;
    this.dimensions =
      options.dimensions !== undefined && Number.isInteger(options.dimensions) && options.dimensions > 0
        ? options.dimensions
        : resolveConfiguredVectorDimensions();
    if (options.assumeAvailable && (options.queryFn || options.pgAdapter)) {
      this.available = true;
      this.checked = true;
    }
  }

  isAvailable(): boolean {
    return this.available;
  }

  hasCheckedAvailability(): boolean {
    return this.checked;
  }

  getFallbackReason(): string | null {
    return this.fallbackReason;
  }

  private resolveQueryFn(): PgQueryFn | null {
    if (this.injectedQueryFn) {
      return this.injectedQueryFn;
    }
    if (this.injectedPgAdapter) {
      return (sql, params) => this.injectedPgAdapter!.executeQuery(sql, params);
    }
    const driver = this.driverOverride ?? getActiveDatabaseDriver();
    if (driver !== 'postgres') {
      return null;
    }
    const adapter = getPostgresAdapter();
    if (!adapter) {
      return null;
    }
    return (sql, params) => adapter.executeQuery(sql, params);
  }

  private markUnavailable(reason: string, errorMessage?: string): PgVectorAvailabilityResult {
    this.available = false;
    this.checked = true;
    this.fallbackReason = reason;
    logStructured('warn', 'pgvector_unavailable_fallback', {
      reason,
      ...(errorMessage ? {error: errorMessage} : {}),
      fallback: 'legacy',
    });
    return {available: false, reason};
  }

  /**
   * Checks whether PostgreSQL and the `vector` extension are available.
   * Never throws: records a structured warning and falls back to legacy mode on failure.
   */
  async checkAvailability(): Promise<PgVectorAvailabilityResult> {
    const driver = this.driverOverride ?? (this.injectedQueryFn || this.injectedPgAdapter ? 'postgres' : getActiveDatabaseDriver());
    if (driver !== 'postgres') {
      return this.markUnavailable(
        'SQLite driver is active; pgvector requires PostgreSQL with the "vector" extension.'
      );
    }
    const queryFn = this.resolveQueryFn();
    if (!queryFn) {
      return this.markUnavailable(
        'PostgreSQL adapter is unavailable; falling back to legacy vector store.'
      );
    }
    try {
      const res = await queryFn(
        `SELECT 1 AS ok FROM pg_extension WHERE extname = $1 LIMIT 1`,
        ['vector']
      );
      if (!res.rows || res.rows.length === 0) {
        return this.markUnavailable(
          'PostgreSQL pgvector extension ("vector") is not installed; falling back to legacy vector store.'
        );
      }
      this.available = true;
      this.checked = true;
      this.fallbackReason = null;
      return {available: true};
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.markUnavailable(
        'Failed to verify pgvector extension on PostgreSQL; falling back to legacy vector store.',
        message
      );
    }
  }

  private async requireQueryFn(): Promise<PgQueryFn> {
    if (!this.checked) {
      await this.checkAvailability();
    }
    if (!this.available) {
      throw new Error(this.fallbackReason || 'pgvector store is unavailable.');
    }
    const queryFn = this.resolveQueryFn();
    if (!queryFn) {
      this.markUnavailable('PostgreSQL adapter is unavailable; falling back to legacy vector store.');
      throw new Error(this.fallbackReason || 'pgvector store is unavailable.');
    }
    return queryFn;
  }

  async upsert(tenantId: string, chunkId: string, embedding: number[]): Promise<void> {
    const safeTenantId = assertNonEmptyTenantId(tenantId);
    const safeChunkId = assertNonEmptyChunkId(chunkId);
    const vectorLiteral = formatPgVectorLiteral(embedding);
    if (this.dimensions > 0 && embedding.length !== this.dimensions) {
      logStructured('warn', 'pgvector_dimension_mismatch', {
        tenantId: safeTenantId,
        chunkId: safeChunkId,
        expectedDimensions: this.dimensions,
        receivedDimensions: embedding.length,
      });
    }
    const queryFn = await this.requireQueryFn();
    const id = `vec_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const createdAt = new Date().toISOString();

    await queryFn(
      `INSERT INTO embedding_vectors (id, tenant_id, chunk_id, embedding, created_at)
       VALUES ($1, $2, $3, $4::vector, $5)
       ON CONFLICT (tenant_id, chunk_id) DO UPDATE SET
         embedding = EXCLUDED.embedding,
         created_at = EXCLUDED.created_at
       WHERE embedding_vectors.tenant_id = $2`,
      [id, safeTenantId, safeChunkId, vectorLiteral, createdAt]
    );
  }

  async search(tenantId: string, queryEmbedding: number[], topK: number): Promise<VectorSearchHit[]> {
    const safeTenantId = assertNonEmptyTenantId(tenantId);
    const vectorLiteral = formatPgVectorLiteral(queryEmbedding);
    const limit = Math.max(1, Math.min(200, Math.trunc(Number(topK) || 10)));
    const queryFn = await this.requireQueryFn();

    const res = await queryFn(
      `SELECT chunk_id,
              (embedding <=> $2::vector) AS distance,
              (1 - (embedding <=> $2::vector)) AS score
       FROM embedding_vectors
       WHERE tenant_id = $1
       ORDER BY embedding <=> $2::vector ASC
       LIMIT $3`,
      [safeTenantId, vectorLiteral, limit]
    );

    const hits: VectorSearchHit[] = [];
    for (const row of res.rows) {
      const chunkId = row.chunk_id ? String(row.chunk_id) : '';
      if (!chunkId) continue;
      const distance = Number(row.distance ?? 1);
      const rawScore =
        row.score !== undefined && row.score !== null ? Number(row.score) : 1 - distance;
      const score = Number.isFinite(rawScore) ? rawScore : 0;
      hits.push({
        chunkId,
        distance: Number.isFinite(distance) ? distance : 1,
        score: Number(score.toFixed(6)),
      });
    }
    return hits;
  }
}

export interface VectorStoreStack {
  modeRequested: VectorStoreMode;
  dualWrite: boolean;
  pgVectorStore: PgVectorStore;
  activeStoreName: VectorStoreMode;
  fallbackActive: boolean;
  getFallbackReason(): string | null;
  probeAvailability(): Promise<PgVectorAvailabilityResult>;
}

export function resolveVectorStoreStack(options: {
  env?: NodeJS.ProcessEnv;
  pgVectorStore?: PgVectorStore;
} = {}): VectorStoreStack {
  const env = options.env ?? process.env;
  const modeRequested = parseVectorStoreMode(env);
  const dualWrite = isVectorDualWriteEnabled(env);
  const pgVectorStore = options.pgVectorStore ?? new PgVectorStore();

  return {
    modeRequested,
    dualWrite,
    pgVectorStore,
    get activeStoreName(): VectorStoreMode {
      return modeRequested === 'pgvector' && pgVectorStore.isAvailable() ? 'pgvector' : 'legacy';
    },
    get fallbackActive(): boolean {
      return modeRequested === 'pgvector' && !pgVectorStore.isAvailable();
    },
    getFallbackReason(): string | null {
      return pgVectorStore.getFallbackReason();
    },
    async probeAvailability(): Promise<PgVectorAvailabilityResult> {
      if (modeRequested !== 'pgvector' && !dualWrite) {
        return {available: false, reason: 'Legacy vector store mode configured.'};
      }
      return pgVectorStore.checkAvailability();
    },
  };
}
