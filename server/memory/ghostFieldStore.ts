/**
 * Ghost field SQLite store + ingest (agent browser memory).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {
  confidenceForField,
  defaultTtlSecondsForField,
  extractFieldsFromRetrieval,
  hashFieldValue,
  normalizeFieldName,
  type GhostFieldRecord,
} from './ghostFieldCore.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'originzero.db');

let db: DatabaseSync | null = null;

function ensureGhostFieldSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ghost_fields (
      field_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      project_id TEXT,
      project_scope TEXT NOT NULL DEFAULT '',
      hostname TEXT NOT NULL,
      url TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      field_name TEXT NOT NULL,
      value_text TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'string',
      content_hash TEXT NOT NULL,
      confidence INTEGER NOT NULL DEFAULT 0,
      source_layer TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_verified_at TEXT NOT NULL,
      last_changed_at TEXT NOT NULL,
      fetch_count INTEGER NOT NULL DEFAULT 1,
      ttl_seconds INTEGER NOT NULL DEFAULT 3600,
      UNIQUE(tenant_id, project_scope, url, field_name)
    );
    CREATE TABLE IF NOT EXISTS ghost_field_history (
      history_id TEXT PRIMARY KEY,
      field_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      project_id TEXT,
      field_name TEXT NOT NULL,
      old_value_text TEXT,
      new_value_text TEXT NOT NULL,
      old_hash TEXT,
      new_hash TEXT NOT NULL,
      confidence INTEGER NOT NULL,
      source_layer TEXT NOT NULL,
      request_id TEXT,
      observed_at TEXT NOT NULL
    );
  `);

  const fieldCols = database.prepare(`PRAGMA table_info(ghost_fields)`).all() as Array<{name: string}>;
  if (!fieldCols.some((c) => c.name === 'project_scope')) {
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(`
        CREATE TABLE ghost_fields_v2 (
          field_id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          project_id TEXT,
          project_scope TEXT NOT NULL DEFAULT '',
          hostname TEXT NOT NULL,
          url TEXT NOT NULL,
          entity_key TEXT NOT NULL,
          field_name TEXT NOT NULL,
          value_text TEXT NOT NULL,
          value_type TEXT NOT NULL DEFAULT 'string',
          content_hash TEXT NOT NULL,
          confidence INTEGER NOT NULL DEFAULT 0,
          source_layer TEXT NOT NULL,
          extraction_method TEXT NOT NULL,
          verified INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_verified_at TEXT NOT NULL,
          last_changed_at TEXT NOT NULL,
          fetch_count INTEGER NOT NULL DEFAULT 1,
          ttl_seconds INTEGER NOT NULL DEFAULT 3600,
          UNIQUE(tenant_id, project_scope, url, field_name)
        );
        INSERT INTO ghost_fields_v2 (
          field_id, tenant_id, project_id, project_scope, hostname, url, entity_key,
          field_name, value_text, value_type, content_hash, confidence, source_layer,
          extraction_method, verified, first_seen_at, last_verified_at, last_changed_at,
          fetch_count, ttl_seconds
        )
        SELECT
          field_id, tenant_id, project_id, COALESCE(project_id, ''), hostname, url, entity_key,
          field_name, value_text, value_type, content_hash, confidence, source_layer,
          extraction_method, verified, first_seen_at, last_verified_at, last_changed_at,
          fetch_count, ttl_seconds
        FROM ghost_fields;
        DROP TABLE ghost_fields;
        ALTER TABLE ghost_fields_v2 RENAME TO ghost_fields;
      `);
      database.exec('COMMIT');
    } catch (err) {
      database.exec('ROLLBACK');
      throw err;
    }
  }

  const historyCols = database.prepare(`PRAGMA table_info(ghost_field_history)`).all() as Array<{name: string}>;
  if (!historyCols.some((c) => c.name === 'project_id')) {
    database.exec(`ALTER TABLE ghost_field_history ADD COLUMN project_id TEXT;`);
  }

  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_url ON ghost_fields(tenant_id, project_scope, url);
    CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_host ON ghost_fields(tenant_id, hostname);
    CREATE INDEX IF NOT EXISTS idx_ghost_field_history_field ON ghost_field_history(field_id, observed_at DESC);
  `);
}

function getDb(): DatabaseSync {
  if (db) return db;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, {recursive: true});
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON');
  ensureGhostFieldSchema(db);
  return db;
}

function upsertGhostField(input: {
  tenantId: string;
  projectId: string | null;
  hostname: string;
  url: string;
  entityKey: string;
  fieldName: string;
  valueText: string;
  valueType: string;
  contentHash: string;
  confidence: number;
  sourceLayer: string;
  extractionMethod: string;
  verified: boolean;
  observedAt: string;
  ttlSeconds: number;
  requestId?: string | null;
}): {written: boolean; changed: boolean; fieldId: string} {
  const database = getDb();
  const projectScope = input.projectId ?? '';
  const existing = database
    .prepare(
      `SELECT field_id, content_hash, confidence, verified, value_text
       FROM ghost_fields WHERE tenant_id = ? AND project_scope = ? AND url = ? AND field_name = ?`
    )
    .get(input.tenantId, projectScope, input.url, input.fieldName) as
    | {
        field_id: string;
        content_hash: string;
        confidence: number;
        verified: number;
        value_text: string;
      }
    | undefined;

  if (existing) {
    if (
      Boolean(existing.verified) &&
      existing.confidence > input.confidence &&
      existing.content_hash !== input.contentHash
    ) {
      database
        .prepare(
          `UPDATE ghost_fields SET fetch_count = fetch_count + 1, last_verified_at = ? WHERE field_id = ?`
        )
        .run(input.observedAt, existing.field_id);
      return {written: false, changed: false, fieldId: existing.field_id};
    }

    const changed = existing.content_hash !== input.contentHash;
    if (changed) {
      database
        .prepare(
          `UPDATE ghost_fields SET
            project_id = ?, project_scope = ?, hostname = ?, entity_key = ?, value_text = ?, value_type = ?,
            content_hash = ?, confidence = ?, source_layer = ?, extraction_method = ?,
            verified = ?, last_verified_at = ?, last_changed_at = ?, fetch_count = fetch_count + 1,
            ttl_seconds = ?
          WHERE field_id = ?`
        )
        .run(
          input.projectId,
          projectScope,
          input.hostname,
          input.entityKey,
          input.valueText,
          input.valueType,
          input.contentHash,
          input.confidence,
          input.sourceLayer,
          input.extractionMethod,
          input.verified ? 1 : 0,
          input.observedAt,
          input.observedAt,
          input.ttlSeconds,
          existing.field_id
        );
      database
        .prepare(
          `INSERT INTO ghost_field_history
           (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
            old_hash, new_hash, confidence, source_layer, request_id, observed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `gfh_${crypto.randomBytes(8).toString('hex')}`,
          existing.field_id,
          input.tenantId,
          input.projectId,
          input.fieldName,
          existing.value_text,
          input.valueText,
          existing.content_hash,
          input.contentHash,
          input.confidence,
          input.sourceLayer,
          input.requestId ?? null,
          input.observedAt
        );
    } else {
      database
        .prepare(
          `UPDATE ghost_fields SET
            fetch_count = fetch_count + 1, last_verified_at = ?, confidence = ?,
            source_layer = ?, extraction_method = ?, verified = ?, ttl_seconds = ?
          WHERE field_id = ?`
        )
        .run(
          input.observedAt,
          input.confidence,
          input.sourceLayer,
          input.extractionMethod,
          input.verified ? 1 : 0,
          input.ttlSeconds,
          existing.field_id
        );
    }
    return {written: true, changed, fieldId: existing.field_id};
  }

  const fieldId = `gf_${crypto.randomBytes(8).toString('hex')}`;
  database
    .prepare(
      `INSERT INTO ghost_fields
       (field_id, tenant_id, project_id, project_scope, hostname, url, entity_key, field_name,
        value_text, value_type, content_hash, confidence, source_layer, extraction_method,
        verified, first_seen_at, last_verified_at, last_changed_at, fetch_count, ttl_seconds)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      fieldId,
      input.tenantId,
      input.projectId,
      projectScope,
      input.hostname,
      input.url,
      input.entityKey,
      input.fieldName,
      input.valueText,
      input.valueType,
      input.contentHash,
      input.confidence,
      input.sourceLayer,
      input.extractionMethod,
      input.verified ? 1 : 0,
      input.observedAt,
      input.observedAt,
      input.observedAt,
      input.ttlSeconds
    );
  database
    .prepare(
      `INSERT INTO ghost_field_history
       (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
        old_hash, new_hash, confidence, source_layer, request_id, observed_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?)`
    )
    .run(
      `gfh_${crypto.randomBytes(8).toString('hex')}`,
      fieldId,
      input.tenantId,
      input.projectId,
      input.fieldName,
      input.valueText,
      input.contentHash,
      input.confidence,
      input.sourceLayer,
      input.requestId ?? null,
      input.observedAt
    );
  return {written: true, changed: true, fieldId};
}

export type GhostFieldIngestInput = {
  tenantId: string;
  projectId?: string | null;
  url: string;
  hostname: string;
  title?: string;
  structuredJson?: Record<string, unknown> | null;
  markdown?: string;
  qualityScore: number;
  sourceLayer: string;
  requestId?: string;
};

export function ingestRetrievalIntoGhostFields(input: GhostFieldIngestInput): {
  written: number;
  changed: number;
  skippedLowConfidence: number;
  fields: string[];
} {
  const extracted = extractFieldsFromRetrieval({
    title: input.title,
    structuredJson: input.structuredJson,
    markdown: input.markdown,
  });
  let written = 0;
  let changed = 0;
  let skippedLowConfidence = 0;
  const fields: string[] = [];
  const now = new Date().toISOString();

  for (const f of extracted) {
    const confidence = confidenceForField(input.qualityScore, input.sourceLayer, f.extractionMethod);
    if (confidence < 35) {
      skippedLowConfidence += 1;
      continue;
    }
    const result = upsertGhostField({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      hostname: input.hostname,
      url: input.url,
      entityKey: `${input.hostname}|${normalizeFieldName(input.url)}`,
      fieldName: f.fieldName,
      valueText: f.valueText,
      valueType: f.valueType,
      contentHash: hashFieldValue(f.valueText),
      confidence,
      sourceLayer: input.sourceLayer,
      extractionMethod: f.extractionMethod,
      verified: confidence >= 70,
      observedAt: now,
      ttlSeconds: defaultTtlSecondsForField(f.fieldName),
      requestId: input.requestId ?? null,
    });
    if (result.written) {
      written += 1;
      fields.push(f.fieldName);
      if (result.changed) changed += 1;
    } else skippedLowConfidence += 1;
  }
  return {written, changed, skippedLowConfidence, fields};
}

export function readGhostFieldsForUrl(
  tenantId: string,
  url: string,
  opts?: {projectId?: string | null; onlyFresh?: boolean}
): GhostFieldRecord[] {
  const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
  const rows = hasProjectScope
    ? (getDb()
        .prepare(
          `SELECT * FROM ghost_fields WHERE tenant_id = ? AND project_scope = ? AND url = ? ORDER BY field_name ASC`
        )
        .all(tenantId, opts.projectId ?? '', url) as any[])
    : (getDb()
        .prepare(`SELECT * FROM ghost_fields WHERE tenant_id = ? AND url = ? ORDER BY field_name ASC`)
        .all(tenantId, url) as any[]);
  const now = Date.now();
  return rows
    .filter((r) => {
      if (opts?.onlyFresh) {
        const verifiedAt = Date.parse(r.last_verified_at);
        if (!Number.isFinite(verifiedAt)) return false;
        if (now - verifiedAt > Number(r.ttl_seconds) * 1000) return false;
      }
      return true;
    })
    .map((r) => ({
      fieldId: r.field_id,
      tenantId: r.tenant_id,
      projectId: r.project_id ?? null,
      hostname: r.hostname,
      url: r.url,
      entityKey: r.entity_key,
      fieldName: r.field_name,
      valueText: r.value_text,
      valueType: r.value_type,
      contentHash: r.content_hash,
      confidence: r.confidence,
      sourceLayer: r.source_layer,
      extractionMethod: r.extraction_method,
      verified: Boolean(r.verified),
      firstSeenAt: r.first_seen_at,
      lastVerifiedAt: r.last_verified_at,
      lastChangedAt: r.last_changed_at,
      fetchCount: r.fetch_count,
      ttlSeconds: r.ttl_seconds,
    }));
}

export function getGhostFieldHistory(
  tenantId: string,
  fieldId: string,
  limit = 20,
  opts?: {projectId?: string | null}
): Array<{
  historyId: string;
  fieldId: string;
  fieldName: string;
  oldValueText: string | null;
  newValueText: string;
  observedAt: string;
  confidence: number;
  sourceLayer: string;
}> {
  const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
  const rows = hasProjectScope
    ? (getDb()
        .prepare(
          `SELECT h.* FROM ghost_field_history h
           LEFT JOIN ghost_fields f ON f.field_id = h.field_id
           WHERE h.tenant_id = ? AND h.field_id = ?
             AND COALESCE(h.project_id, f.project_id, '') = ?
           ORDER BY h.observed_at DESC LIMIT ?`
        )
        .all(tenantId, fieldId, opts.projectId ?? '', limit) as any[])
    : (getDb()
        .prepare(
          `SELECT * FROM ghost_field_history WHERE tenant_id = ? AND field_id = ?
           ORDER BY observed_at DESC LIMIT ?`
        )
        .all(tenantId, fieldId, limit) as any[]);
  return rows.map((r) => ({
    historyId: r.history_id,
    fieldId: r.field_id,
    fieldName: r.field_name,
    oldValueText: r.old_value_text ?? null,
    newValueText: r.new_value_text,
    observedAt: r.observed_at,
    confidence: r.confidence,
    sourceLayer: r.source_layer,
  }));
}
