/**
 * OriginZero Model Intelligence — Read-Only PostgreSQL Connector Adapter.
 *
 * Security guarantees:
 *  - Validates DB host against SSRF rules (blocks metadata & private IPs unless
 *    ORIGINZERO_CONNECTOR_ALLOW_LOCAL_DB=true or explicit test opt-in).
 *  - Executes inside a `BEGIN READ ONLY` transaction to prevent accidental writes.
 *  - Strictly allowlists schema/table/column identifiers (`^[a-zA-Z_][a-zA-Z0-9_]*$`).
 *  - Parameterizes all checkpoint cursor values.
 */
import net from 'node:net';
import pg from 'pg';
import {ConnectorError, type ConnectorAuthType, type ConnectorCheckpoint, type ConnectorManifest, type ConnectorRuntimeContext, type DiscoveredResource, type FetchedResource, type OriginZeroConnector, type ResourceChangeEvent} from '../types.ts';
import {buildSafeFilename, formatJsonBytes} from './baseHttp.ts';

const SAFE_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertSafeIdent(name: string, kind: string): string {
  const clean = name.trim();
  if (!SAFE_IDENT.test(clean)) {
    throw new ConnectorError(`Invalid PostgreSQL ${kind} identifier.`, 400, 'INVALID_DB_IDENTIFIER');
  }
  return clean;
}

function isBlockedDbHost(host: string, allowLocal: boolean): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata.goog') {
    return true;
  }
  if (allowLocal) return false;
  if (h === 'localhost' || h === '::1') return true;
  if (net.isIPv4(h)) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

export class PostgresConnector implements OriginZeroConnector {
  private readonly allowLocalForTests?: boolean;

  constructor(options?: {allowLocalForTests?: boolean}) {
    this.allowLocalForTests = options?.allowLocalForTests;
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'postgresql',
      provider: 'postgresql',
      category: 'databases',
      displayName: 'PostgreSQL',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Read-only PostgreSQL table discovery and incremental row snapshot export using parameterized checkpoint queries.',
      authTypes: ['db_credentials'],
      defaultAuthType: 'db_credentials',
      supportedResourceTypes: ['table'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Database table rows do not carry end-user ACLs; enforce access via OriginZero Knowledge Space permissions.',
      rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
      requiredConfigFields: [
        {key: 'host', label: 'Database Host', type: 'text', required: false, placeholder: 'db.example.com'},
        {key: 'port', label: 'Port', type: 'number', required: false, placeholder: '5432'},
        {key: 'database', label: 'Database Name', type: 'text', required: false},
        {key: 'schema', label: 'Schema', type: 'text', required: false, placeholder: 'public'},
        {key: 'incrementalColumn', label: 'Incremental Timestamp/ID Column', type: 'text', required: false, placeholder: 'updated_at'},
        {key: 'maxRowsPerTable', label: 'Max Rows per Table', type: 'number', required: false, placeholder: '500'},
        {key: 'ssl', label: 'Require TLS/SSL', type: 'boolean', required: false},
      ],
      supportedWebhookEvents: [],
    };
  }

  private resolveClientConfig(ctx: ConnectorRuntimeContext): pg.ClientConfig {
    const allowLocal = Boolean(this.allowLocalForTests || process.env.ORIGINZERO_CONNECTOR_ALLOW_LOCAL_DB === 'true');
    if (ctx.secret.connectionString?.trim()) {
      let parsed: URL;
      try {
        parsed = new URL(ctx.secret.connectionString.trim());
      } catch {
        throw new ConnectorError('Invalid PostgreSQL connection string.', 400, 'INVALID_DB_CONFIG');
      }
      if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
        throw new ConnectorError('Connection string must use postgres:// or postgresql://.', 400, 'INVALID_DB_CONFIG');
      }
      if (isBlockedDbHost(parsed.hostname, allowLocal)) {
        throw new ConnectorError('Database host is blocked by outbound security policy.', 403, 'SSRF_BLOCKED');
      }
      return {
        connectionString: ctx.secret.connectionString.trim(),
        connectionTimeoutMillis: Math.min(15_000, ctx.timeoutMs ?? 10_000),
        statement_timeout: Math.min(20_000, ctx.timeoutMs ?? 15_000),
        ssl: ctx.config.ssl === true ? {rejectUnauthorized: true} : undefined,
      };
    }

    const host = String(ctx.config.host ?? '').trim();
    const database = String(ctx.config.database ?? '').trim();
    if (!host || !database) {
      throw new ConnectorError('PostgreSQL host and database (or connectionString secret) are required.', 400, 'INVALID_DB_CONFIG');
    }
    if (isBlockedDbHost(host, allowLocal)) {
      throw new ConnectorError('Database host is blocked by outbound security policy.', 403, 'SSRF_BLOCKED');
    }
    return {
      host,
      port: Number(ctx.config.port ?? 5432),
      database,
      user: ctx.secret.username,
      password: ctx.secret.password,
      connectionTimeoutMillis: Math.min(15_000, ctx.timeoutMs ?? 10_000),
      statement_timeout: Math.min(20_000, ctx.timeoutMs ?? 15_000),
      ssl: ctx.config.ssl === false ? undefined : {rejectUnauthorized: true},
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'db_credentials') {
      return {valid: false, error: 'PostgreSQL requires db_credentials auth.'};
    }
    if (config.schema !== undefined && typeof config.schema === 'string' && config.schema.trim()) {
      try {
        assertSafeIdent(config.schema, 'schema');
      } catch (err) {
        return {valid: false, error: err instanceof Error ? err.message : 'Invalid schema.'};
      }
    }
    if (config.incrementalColumn !== undefined && typeof config.incrementalColumn === 'string' && config.incrementalColumn.trim()) {
      try {
        assertSafeIdent(config.incrementalColumn, 'column');
      } catch (err) {
        return {valid: false, error: err instanceof Error ? err.message : 'Invalid column.'};
      }
    }
    const allowLocal = Boolean(this.allowLocalForTests || process.env.ORIGINZERO_CONNECTOR_ALLOW_LOCAL_DB === 'true');
    if (typeof config.host === 'string' && config.host.trim() && isBlockedDbHost(config.host, allowLocal)) {
      return {valid: false, error: 'Database host is blocked by outbound security policy.'};
    }
    return {valid: true};
  }

  private async withReadOnlyClient<T>(ctx: ConnectorRuntimeContext, fn: (client: pg.Client) => Promise<T>): Promise<T> {
    const client = new pg.Client(this.resolveClientConfig(ctx));
    await client.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      await client.end().catch(() => {});
    }
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    try {
      const info = await this.withReadOnlyClient(ctx, async (client) => {
        const res = await client.query('SELECT current_database() AS db, version() AS ver');
        return res.rows[0] ?? {};
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        details: {database: info.db ?? null, readOnly: true},
      };
    } catch (err) {
      if (err instanceof ConnectorError && err.code === 'SSRF_BLOCKED') throw err;
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: 'Unable to establish read-only PostgreSQL connection.',
      };
    }
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const schema = assertSafeIdent(String(ctx.config.schema ?? 'public'), 'schema');
    const limit = Math.max(1, Math.min(200, options?.limit ?? 100));
    const tables = await this.withReadOnlyClient(ctx, async (client) => {
      const res = await client.query(
        `SELECT table_schema, table_name, table_type
         FROM information_schema.tables
         WHERE table_schema = $1 AND table_type IN ('BASE TABLE', 'VIEW')
         ORDER BY table_name ASC
         LIMIT $2`,
        [schema, limit]
      );
      return res.rows;
    });

    const resources: DiscoveredResource[] = tables.map((r: any) => ({
      externalResourceId: `${String(r.table_schema)}.${String(r.table_name)}`,
      resourceType: 'table',
      name: `${String(r.table_schema)}.${String(r.table_name)}`,
      sourceUrl: null,
      sourceOwner: null,
      sourceModifiedAt: null,
      etag: null,
      mimeType: 'application/json',
      byteSize: null,
      metadata: {schema: String(r.table_schema), table: String(r.table_name), tableType: String(r.table_type)},
    }));
    return {resources, nextCursor: null};
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const parts = externalResourceId.split('.');
    const schema = assertSafeIdent(parts.length === 2 ? parts[0] : String(ctx.config.schema ?? 'public'), 'schema');
    const table = assertSafeIdent(parts.length === 2 ? parts[1] : parts[0], 'table');
    const maxRows = Math.max(1, Math.min(5000, Number(ctx.config.maxRowsPerTable ?? 500)));
    const incColRaw = typeof ctx.config.incrementalColumn === 'string' && ctx.config.incrementalColumn.trim()
      ? assertSafeIdent(ctx.config.incrementalColumn, 'column')
      : null;

    const rows = await this.withReadOnlyClient(ctx, async (client) => {
      if (incColRaw && ctx.checkpoint?.cursorValue) {
        const res = await client.query(
          `SELECT * FROM "${schema}"."${table}" WHERE "${incColRaw}" > $1 ORDER BY "${incColRaw}" ASC LIMIT $2`,
          [ctx.checkpoint.cursorValue, maxRows]
        );
        return res.rows;
      }
      const res = await client.query(`SELECT * FROM "${schema}"."${table}" LIMIT $1`, [maxRows]);
      return res.rows;
    });

    const content = formatJsonBytes({schema, table, exportedAt: new Date().toISOString(), rowCount: rows.length, rows});
    return {
      externalResourceId,
      resourceType: 'table',
      filename: buildSafeFilename(`${schema}_${table}`, 'json'),
      mimeType: 'application/json',
      content,
      sourceUrl: null,
      sourceOwner: null,
      sourceModifiedAt: new Date().toISOString(),
      etag: null,
      metadata: {...(hint?.metadata ?? {}), schema, table, rowCount: rows.length},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, _checkpoint: ConnectorCheckpoint | null) {
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
    const changes: ResourceChangeEvent[] = discovered.resources.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));
    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: new Date().toISOString(),
        changeToken: null,
        metadata: {tables: discovered.resources.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'PostgreSQL table rows do not carry end-user ACLs.',
    };
  }
}
