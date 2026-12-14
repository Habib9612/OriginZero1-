/**
 * Ghost field store + ingest (agent browser memory).
 * Uses the shared OriginZero database instance instead of a secondary SQLite connection.
 */
import {
  confidenceForField,
  defaultTtlSecondsForField,
  extractFieldsFromRetrieval,
  hashFieldValue,
  normalizeFieldName,
  type GhostFieldRecord,
} from './ghostFieldCore.ts';
import type {GhostFieldHistoryItem} from '../db/databaseTypes.ts';
import {getDatabase} from '../db/index.ts';
import {persistentDb} from '../db/persistentDb.ts';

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

export type GhostFieldIngestSummary = {
  written: number;
  changed: number;
  skippedLowConfidence: number;
  fields: string[];
};

export function ingestRetrievalIntoGhostFields(input: GhostFieldIngestInput): GhostFieldIngestSummary {
  const activeDb = getDatabase();
  if (activeDb.driver !== 'sqlite') {
    throw new Error(
      'Synchronous ingestRetrievalIntoGhostFields is only available with SQLite driver; use ingestRetrievalIntoGhostFieldsAsync.'
    );
  }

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
    const result = persistentDb.upsertGhostField({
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

export async function ingestRetrievalIntoGhostFieldsAsync(
  input: GhostFieldIngestInput
): Promise<GhostFieldIngestSummary> {
  const activeDb = getDatabase();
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
    const result = await activeDb.upsertGhostField({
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
  const activeDb = getDatabase();
  if (activeDb.driver !== 'sqlite') {
    throw new Error(
      'Synchronous readGhostFieldsForUrl is only available with SQLite driver; use readGhostFieldsForUrlAsync.'
    );
  }
  return persistentDb.readGhostFieldsForUrl(tenantId, url, opts);
}

export async function readGhostFieldsForUrlAsync(
  tenantId: string,
  url: string,
  opts?: {projectId?: string | null; onlyFresh?: boolean}
): Promise<GhostFieldRecord[]> {
  return await getDatabase().readGhostFieldsForUrl(tenantId, url, opts);
}

export function getGhostFieldHistory(
  tenantId: string,
  fieldId: string,
  limit = 20,
  opts?: {projectId?: string | null}
): GhostFieldHistoryItem[] {
  const activeDb = getDatabase();
  if (activeDb.driver !== 'sqlite') {
    throw new Error(
      'Synchronous getGhostFieldHistory is only available with SQLite driver; use getGhostFieldHistoryAsync.'
    );
  }
  return persistentDb.getGhostFieldHistory(tenantId, fieldId, limit, opts);
}

export async function getGhostFieldHistoryAsync(
  tenantId: string,
  fieldId: string,
  limit = 20,
  opts?: {projectId?: string | null}
): Promise<GhostFieldHistoryItem[]> {
  return await getDatabase().getGhostFieldHistory(tenantId, fieldId, limit, opts);
}
