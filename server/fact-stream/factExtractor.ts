/**
 * OriginZero Phase 5 — Fact Extraction, Structural Diffing & HMAC Certificate Signing.
 *
 * Extracts deterministic structured facts (JSON-LD fields, HTML/Markdown tables,
 * RSS/Atom items, pricing/feature deltas via Temporal changeDetector, and selector specs)
 * and cryptographically signs canonical FactDelta certificates using HMAC-SHA256.
 */
import crypto from 'node:crypto';
import {compareSnapshots} from '../temporal/changeDetector.ts';
import {canonicalizeTemporalUrl, prepareSnapshotContent, sha256Hex} from '../temporal/normalizer.ts';
import type {TemporalSnapshot} from '../temporal/types.ts';
import type {FactChangeType, FactDeltaChange} from './types.ts';

export interface SignedCertificatePayload {
  watchId: string;
  prevHash: string;
  currHash: string;
  detectedAt: string;
}

export function buildCanonicalCertificateString(payload: SignedCertificatePayload): string {
  return JSON.stringify({
    currHash: payload.currHash,
    detectedAt: payload.detectedAt,
    prevHash: payload.prevHash,
    watchId: payload.watchId,
  });
}

export function signFactDeltaCertificate(
  payload: SignedCertificatePayload,
  secret: string
): string {
  const canonical = buildCanonicalCertificateString(payload);
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

export function verifyFactDeltaCertificate(
  payload: SignedCertificatePayload & {certificateHmac: string},
  secrets: Array<string | null | undefined>
): boolean {
  const provided = (payload.certificateHmac || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'hex');
  for (const secret of secrets) {
    if (!secret || !secret.trim()) continue;
    const expectedHex = signFactDeltaCertificate(
      {
        watchId: payload.watchId,
        prevHash: payload.prevHash,
        currHash: payload.currHash,
        detectedAt: payload.detectedAt,
      },
      secret
    );
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return true;
    }
  }
  return false;
}

export function canonicalizeWatchUrl(
  rawUrl: string,
  options: {allowLoopbackForTests?: boolean} = {}
): {canonicalUrl: string; hostname: string; pathPattern: string} {
  const res = canonicalizeTemporalUrl(rawUrl, options);
  let pathPattern = '/';
  try {
    pathPattern = new URL(res.canonicalUrl).pathname || '/';
  } catch {
    pathPattern = '/';
  }
  return {
    canonicalUrl: res.canonicalUrl,
    hostname: res.hostname,
    pathPattern,
  };
}

function makeFactId(targetUrl: string, field: string, currValue: unknown): string {
  return `fact_${sha256Hex(`${targetUrl}::${field}::${JSON.stringify(currValue ?? null)}`).slice(0, 16)}`;
}

function extractJsonLdObjects(htmlOrText: string): Array<Record<string, unknown>> {
  const results: Array<Record<string, unknown>> = [];
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(htmlOrText)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') results.push(item as Record<string, unknown>);
        }
      } else if (parsed && typeof parsed === 'object') {
        results.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return results;
}

function flattenObjectPaths(
  obj: unknown,
  prefix = '',
  out: Record<string, unknown> = {},
  depth = 0
): Record<string, unknown> {
  if (depth > 4 || obj === null || obj === undefined) return out;
  if (typeof obj !== 'object') {
    if (prefix) out[prefix] = obj;
    return out;
  }
  if (Array.isArray(obj)) {
    obj.slice(0, 10).forEach((item, idx) => {
      flattenObjectPaths(item, `${prefix}[${idx}]`, out, depth + 1);
    });
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    flattenObjectPaths(v, key, out, depth + 1);
  }
  return out;
}

function extractMarkdownTables(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/);
  const rows: Array<Record<string, string>> = [];
  for (let i = 0; i < lines.length - 2; i++) {
    const headerLine = lines[i]?.trim() || '';
    const sepLine = lines[i + 1]?.trim() || '';
    if (
      headerLine.startsWith('|') &&
      headerLine.endsWith('|') &&
      /^\|[\s:|-]+\|$/.test(sepLine)
    ) {
      const headers = headerLine
        .slice(1, -1)
        .split('|')
        .map((h) => h.trim())
        .filter(Boolean);
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        const cols = lines[j]
          .trim()
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim());
        const record: Record<string, string> = {};
        headers.forEach((h, idx) => {
          record[h] = cols[idx] ?? '';
        });
        rows.push(record);
        j += 1;
      }
      i = j - 1;
    }
  }
  return rows;
}

export interface FeedEntry {
  id: string;
  title: string;
  link: string | null;
  published: string | null;
  summary: string | null;
}

export function extractFeedEntries(xmlText: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  const decode = (s: string) =>
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim();

  const tagVal = (block: string, tag: string): string | null => {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    return m ? decode(m[1]) : null;
  };

  // RSS <item>
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xmlText)) !== null && entries.length < 50) {
    const block = m[1];
    const title = tagVal(block, 'title') || '';
    const link = tagVal(block, 'link');
    const guid = tagVal(block, 'guid') || link || title;
    const pubDate = tagVal(block, 'pubDate');
    const desc = tagVal(block, 'description');
    if (title || link) {
      entries.push({id: guid || sha256Hex(block).slice(0, 12), title, link, published: pubDate, summary: desc});
    }
  }

  // Atom <entry>
  if (entries.length === 0) {
    const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
    while ((m = entryRe.exec(xmlText)) !== null && entries.length < 50) {
      const block = m[1];
      const title = tagVal(block, 'title') || '';
      const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i);
      const link = linkMatch ? decode(linkMatch[1]) : tagVal(block, 'link');
      const id = tagVal(block, 'id') || link || title;
      const updated = tagVal(block, 'updated') || tagVal(block, 'published');
      const summary = tagVal(block, 'summary') || tagVal(block, 'content');
      if (title || link) {
        entries.push({id: id || sha256Hex(block).slice(0, 12), title, link, published: updated, summary});
      }
    }
  }

  return entries;
}

function buildMinimalSnapshot(
  url: string,
  content: string,
  snapshotId: string
): TemporalSnapshot {
  const prep = prepareSnapshotContent(content);
  const titleMatch = content.match(/<title[^>]*>([^<]+)<\/title>/i) || content.match(/^#\s+(.+)$/m);
  return {
    snapshotId,
    tenantId: 'delta',
    projectId: null,
    canonicalUrl: url,
    originalUrl: url,
    capturedAt: new Date().toISOString(),
    title: titleMatch ? titleMatch[1].trim() : 'Untitled',
    contentHash: prep.contentHash,
    normalizedHash: prep.normalizedHash,
    retrievalStrategy: 'lite_http',
    qualityScore: 1,
    httpStatus: 200,
    sourceLastModified: null,
    sourceEtag: null,
    extractionVersion: '1.0',
    storageLocation: 'memory',
    byteSize: Buffer.byteLength(prep.extractedContent, 'utf8'),
    compressedBytes: 0,
    deduplicated: false,
    truncated: prep.truncated,
    hasRawHtml: false,
    metadata: {},
    extractedContent: prep.extractedContent,
    normalizedContent: prep.normalizedContent,
  };
}

export interface FactExtractionResult {
  factType: FactChangeType;
  summary: string;
  previousValue: unknown;
  currentValue: unknown;
  changes: FactDeltaChange[];
  confidence: number;
  previousExcerpt: string | null;
  currentExcerpt: string | null;
}

export function extractStructuredFactDeltas(input: {
  targetUrl: string;
  prevContent: string;
  currContent: string;
  prevSnapshotId?: string | null;
  currSnapshotId?: string | null;
  selectorSpec?: Record<string, unknown> | null;
  isFeed?: boolean;
}): FactExtractionResult {
  const changes: FactDeltaChange[] = [];
  let maxConfidence = 0.65;

  // 1. RSS / Atom Feed comparison
  if (input.isFeed || /<(rss|feed)\b/i.test(input.currContent)) {
    const prevItems = extractFeedEntries(input.prevContent);
    const currItems = extractFeedEntries(input.currContent);
    const prevIds = new Set(prevItems.map((i) => `${i.id}::${i.title}`));
    const added = currItems.filter((i) => !prevIds.has(`${i.id}::${i.title}`));
    for (const item of added.slice(0, 10)) {
      changes.push({
        factId: makeFactId(input.targetUrl, `feed.${item.id}`, item.title),
        field: item.link || item.id,
        changeType: 'feed_item_added',
        previousValue: null,
        currentValue: {title: item.title, link: item.link, published: item.published},
        previousExcerpt: prevItems[0]?.title ?? null,
        currentExcerpt: item.title,
      });
    }
    if (added.length > 0) {
      maxConfidence = 0.96;
      const first = added[0];
      return {
        factType: 'feed_item_added',
        summary: `${added.length} new feed item(s): ${first.title}`,
        previousValue: prevItems.slice(0, 3).map((i) => i.title),
        currentValue: added.slice(0, 3).map((i) => i.title),
        changes,
        confidence: maxConfidence,
        previousExcerpt: prevItems[0]?.title ?? null,
        currentExcerpt: added.map((a) => a.title).join('; ').slice(0, 280),
      };
    }
  }

  // 2. JSON-LD structural diff
  const prevLd = extractJsonLdObjects(input.prevContent);
  const currLd = extractJsonLdObjects(input.currContent);
  if (prevLd.length > 0 || currLd.length > 0) {
    const prevFlat = flattenObjectPaths(prevLd);
    const currFlat = flattenObjectPaths(currLd);
    const allKeys = new Set([...Object.keys(prevFlat), ...Object.keys(currFlat)]);
    for (const key of allKeys) {
      if (JSON.stringify(prevFlat[key]) !== JSON.stringify(currFlat[key])) {
        const isPrice = /price|amount|currency/i.test(key);
        changes.push({
          factId: makeFactId(input.targetUrl, `jsonld.${key}`, currFlat[key]),
          field: `jsonld.${key}`,
          changeType: isPrice ? 'price_change' : 'field_updated',
          previousValue: prevFlat[key] ?? null,
          currentValue: currFlat[key] ?? null,
          previousExcerpt: prevFlat[key] !== undefined ? `${key}: ${String(prevFlat[key])}` : null,
          currentExcerpt: currFlat[key] !== undefined ? `${key}: ${String(currFlat[key])}` : null,
        });
        maxConfidence = Math.max(maxConfidence, isPrice ? 0.95 : 0.9);
      }
    }
  }

  // 3. Markdown Table comparison
  const prevRows = extractMarkdownTables(input.prevContent);
  const currRows = extractMarkdownTables(input.currContent);
  if (prevRows.length > 0 || currRows.length > 0) {
    const maxLen = Math.max(prevRows.length, currRows.length);
    for (let i = 0; i < maxLen; i++) {
      const p = prevRows[i];
      const c = currRows[i];
      if (JSON.stringify(p) !== JSON.stringify(c)) {
        const keyLabel =
          (c && Object.values(c)[0]) || (p && Object.values(p)[0]) || `row_${i + 1}`;
        changes.push({
          factId: makeFactId(input.targetUrl, `table.row_${i}`, c),
          field: `table.${keyLabel}`,
          changeType: 'table_row_changed',
          previousValue: p ?? null,
          currentValue: c ?? null,
          previousExcerpt: p ? JSON.stringify(p).slice(0, 200) : null,
          currentExcerpt: c ? JSON.stringify(c).slice(0, 200) : null,
        });
        maxConfidence = Math.max(maxConfidence, 0.9);
      }
    }
  }

  // 4. Temporal deterministic comparison (pricing lines, title, features, paragraphs)
  const prevSnap = buildMinimalSnapshot(
    input.targetUrl,
    input.prevContent,
    input.prevSnapshotId || 'snp_prev'
  );
  const currSnap = buildMinimalSnapshot(
    input.targetUrl,
    input.currContent,
    input.currSnapshotId || 'snp_curr'
  );
  const comparison = compareSnapshots(prevSnap, currSnap);

  for (const p of comparison.pricingChanges ?? []) {
    const fieldName = p.current?.context || p.previous?.context || 'price';
    const currVal = p.current?.amount ?? null;
    const prevVal = p.previous?.amount ?? null;
    changes.push({
      factId: makeFactId(input.targetUrl, `price.${fieldName}`, currVal),
      field: fieldName,
      changeType: 'price_change',
      previousValue: prevVal,
      currentValue: currVal,
      previousExcerpt: p.previous ? `${p.previous.raw} (${p.previous.context})` : null,
      currentExcerpt: p.current ? `${p.current.raw} (${p.current.context})` : null,
    });
    maxConfidence = Math.max(maxConfidence, 0.94);
  }

  const titleChanged =
    comparison.currentSnapshot.title !== comparison.previousSnapshot.title ||
    comparison.metadataDifferences?.some((d) => d.field === 'title');
  if (titleChanged) {
    changes.push({
      factId: makeFactId(input.targetUrl, 'metadata.title', currSnap.title),
      field: 'title',
      changeType: 'metadata_updated',
      previousValue: prevSnap.title,
      currentValue: currSnap.title,
      previousExcerpt: prevSnap.title,
      currentExcerpt: currSnap.title,
    });
    maxConfidence = Math.max(maxConfidence, 0.88);
  }

  // 5. Optional selectorSpec regex / keyword / line match
  if (input.selectorSpec && typeof input.selectorSpec === 'object') {
    const pattern =
      typeof input.selectorSpec.regex === 'string' && input.selectorSpec.regex.trim()
        ? input.selectorSpec.regex.trim()
        : null;
    if (pattern && pattern.length <= 120) {
      try {
        const re = new RegExp(pattern, 'i');
        const prevMatch = input.prevContent.match(re)?.[0] ?? null;
        const currMatch = input.currContent.match(re)?.[0] ?? null;
        if (prevMatch !== currMatch) {
          changes.push({
            factId: makeFactId(input.targetUrl, 'selector.regex', currMatch),
            field: 'selector_match',
            changeType: 'field_updated',
            previousValue: prevMatch,
            currentValue: currMatch,
            previousExcerpt: prevMatch,
            currentExcerpt: currMatch,
          });
          maxConfidence = Math.max(maxConfidence, 0.92);
        }
      } catch {
        // Ignore invalid user regex safely
      }
    }
  }

  // 6. Fallback to deterministic line diff excerpt if no higher-order fact matched
  if (changes.length === 0) {
    const prevExcerpt =
      comparison.removedPassages?.[0]?.currentText ??
      comparison.modifiedPassages?.[0]?.previousText ??
      input.prevContent.trim().slice(0, 240);
    const currExcerpt =
      comparison.addedPassages?.[0]?.currentText ??
      comparison.modifiedPassages?.[0]?.currentText ??
      input.currContent.trim().slice(0, 240);

    changes.push({
      factId: makeFactId(input.targetUrl, 'content.body', currSnap.normalizedHash),
      field: 'content',
      changeType: 'content_changed',
      previousValue: prevExcerpt || null,
      currentValue: currExcerpt || null,
      previousExcerpt: prevExcerpt || null,
      currentExcerpt: currExcerpt || null,
    });
    return {
      factType: 'content_changed',
      summary: currExcerpt
        ? `Content updated: ${currExcerpt.slice(0, 140)}`
        : 'Source content hash changed.',
      previousValue: prevExcerpt || null,
      currentValue: currExcerpt || null,
      changes: changes.slice(0, 20),
      confidence: 0.65,
      previousExcerpt: prevExcerpt || null,
      currentExcerpt: currExcerpt || null,
    };
  }

  const primary = changes[0];
  const summary =
    changes.length === 1
      ? `${primary.field}: ${String(primary.previousValue ?? 'unset')} -> ${String(primary.currentValue ?? 'unset')}`
      : `${changes.length} structured changes (${primary.field}: ${String(primary.previousValue ?? 'unset')} -> ${String(primary.currentValue ?? 'unset')})`;

  return {
    factType: primary.changeType,
    summary: summary.slice(0, 300),
    previousValue: primary.previousValue,
    currentValue: primary.currentValue,
    changes: changes.slice(0, 25),
    confidence: Math.round(maxConfidence * 100) / 100,
    previousExcerpt: primary.previousExcerpt,
    currentExcerpt: primary.currentExcerpt,
  };
}
