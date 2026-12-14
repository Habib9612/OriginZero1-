/**
 * Ghost Field Memory — agent-browser working memory at field level.
 * Complements page-level GhostCache (LRU/Valkey) with durable structured fields in SQLite.
 */
import crypto from 'node:crypto';
import {persistentDb} from '../db/persistentDb.ts';
import type {RetrievalLayer} from '../types.ts';

export type GhostFieldRecord = {
  fieldId: string;
  tenantId: string;
  projectId: string | null;
  hostname: string;
  url: string;
  entityKey: string;
  fieldName: string;
  valueText: string;
  valueType: 'string' | 'number' | 'boolean' | 'json';
  contentHash: string;
  confidence: number;
  sourceLayer: string;
  extractionMethod: string;
  verified: boolean;
  firstSeenAt: string;
  lastVerifiedAt: string;
  lastChangedAt: string;
  fetchCount: number;
  ttlSeconds: number;
};

export type ExtractedField = {
  fieldName: string;
  valueText: string;
  valueType: 'string' | 'number' | 'boolean' | 'json';
  extractionMethod: string;
};

const VOLATILE_FIELD_RE = /^(price|sale_price|availability|stock|inventory|rate|quote|score|rating)$/i;

export function normalizeFieldName(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
    .slice(0, 64);
}

export function hashFieldValue(valueText: string): string {
  return crypto.createHash('sha256').update(valueText).digest('hex');
}

export function defaultTtlSecondsForField(fieldName: string): number {
  if (VOLATILE_FIELD_RE.test(fieldName)) return 300;
  if (/title|name|brand|sku|product_id|canonical/i.test(fieldName)) return 86400;
  return 3600;
}

function pushPrimitive(
  out: ExtractedField[],
  fieldName: string,
  value: unknown,
  extractionMethod: string
): void {
  const name = normalizeFieldName(fieldName);
  if (!name || name === 'url' || name === 'selected_method' || name === 'request_id') return;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 4000) return;
    out.push({fieldName: name, valueText: trimmed, valueType: 'string', extractionMethod});
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push({
      fieldName: name,
      valueText: String(value),
      valueType: 'number',
      extractionMethod,
    });
    return;
  }
  if (typeof value === 'boolean') {
    out.push({
      fieldName: name,
      valueText: value ? 'true' : 'false',
      valueType: 'boolean',
      extractionMethod,
    });
  }
}

/**
 * Derive field-level memories from structured extraction + title.
 * Deterministic; no LLM.
 */
export function extractFieldsFromRetrieval(input: {
  title?: string;
  structuredJson?: Record<string, unknown> | null;
  markdown?: string;
}): ExtractedField[] {
  const out: ExtractedField[] = [];
  const structured = input.structuredJson || {};

  if (input.title && input.title !== 'Untitled Page' && input.title !== 'Empty Response') {
    pushPrimitive(out, 'title', input.title, 'extraction.title');
  }

  for (const [key, value] of Object.entries(structured)) {
    if (key === 'title' && typeof value === 'string') {
      pushPrimitive(out, 'title', value, 'structured.title');
      continue;
    }
    if (value !== null && typeof value === 'object') {
      if (key === 'meta' || key === 'product' || key === 'offers' || key === 'openGraph') {
        for (const [k2, v2] of Object.entries(value as Record<string, unknown>)) {
          pushPrimitive(out, `${key}.${k2}`, v2, `structured.${key}`);
        }
      }
      continue;
    }
    pushPrimitive(out, key, value, 'structured.top_level');
  }

  const byName = new Map<string, ExtractedField>();
  for (const f of out) {
    const prev = byName.get(f.fieldName);
    if (!prev || f.valueText.length >= prev.valueText.length) {
      byName.set(f.fieldName, f);
    }
  }
  return [...byName.values()].slice(0, 40);
}

export function confidenceForField(
  qualityScore: number,
  sourceLayer: RetrievalLayer | string,
  extractionMethod: string
): number {
  let c = Math.max(0, Math.min(100, qualityScore));
  if (sourceLayer === 'live_browser') c = Math.min(100, c + 5);
  if (sourceLayer === 'ghost_cache') c = Math.max(0, c - 5);
  if (extractionMethod.startsWith('structured')) c = Math.min(100, c + 3);
  return Math.round(c);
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

export type GhostFieldIngestResult = {
  written: number;
  changed: number;
  skippedLowConfidence: number;
  fields: string[];
};

/**
 * Persist field-level Ghost memory after a successful retrieval.
 * Never overwrites a verified higher-confidence value with a lower-confidence one.
 */
export function ingestRetrievalIntoGhostFields(input: GhostFieldIngestInput): GhostFieldIngestResult {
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

    const contentHash = hashFieldValue(f.valueText);
    const ttlSeconds = defaultTtlSecondsForField(f.fieldName);
    const entityKey = `${input.hostname}|${normalizeFieldName(input.url)}`;

    const result = persistentDb.upsertGhostField({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      hostname: input.hostname,
      url: input.url,
      entityKey,
      fieldName: f.fieldName,
      valueText: f.valueText,
      valueType: f.valueType,
      contentHash,
      confidence,
      sourceLayer: input.sourceLayer,
      extractionMethod: f.extractionMethod,
      verified: confidence >= 70,
      observedAt: now,
      ttlSeconds,
      requestId: input.requestId ?? null,
    });

    if (result.written) {
      written += 1;
      fields.push(f.fieldName);
      if (result.changed) changed += 1;
    } else {
      skippedLowConfidence += 1;
    }
  }

  return {written, changed, skippedLowConfidence, fields};
}

export function readGhostFieldsForUrl(
  tenantId: string,
  url: string,
  opts?: {projectId?: string | null; onlyFresh?: boolean}
): GhostFieldRecord[] {
  return persistentDb.listGhostFieldsForUrl(tenantId, url, opts);
}
