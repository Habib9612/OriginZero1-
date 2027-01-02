/**
 * OriginZero GIE-07 — Signal Normalizer & Content-Hash Deduplicator.
 *
 * Reuses entity-resolution normalization to canonicalize entity names,
 * merges duplicate mentions within a single extraction pass, drops signals
 * below a confidence floor, and computes deterministic SHA-256 content hashes
 * so re-fetching the same page never re-proposes identical signals.
 */
import crypto from 'node:crypto';
import {normalizeEntityName} from '../entity-resolution/normalization.ts';
import type {NormalizedSignal, RawExtractedSignal} from './types.ts';

export const DEFAULT_MIN_SIGNAL_CONFIDENCE = 0.5;

function sha256Hex(parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join('\u001f'), 'utf8').digest('hex');
}

function canonicalText(raw: string): string {
  return (normalizeEntityName(raw).normalized || raw.trim().toLowerCase()).replace(/\s+/g, ' ');
}

export function computeSignalContentHash(signal: RawExtractedSignal): string {
  const p = signal.payload;
  const sourceRef = (p.provenance.sourceUrl || p.provenance.documentId || p.provenance.sourceRef || '')
    .trim()
    .toLowerCase();

  if (p.kind === 'entity') {
    return sha256Hex([
      'entity',
      sourceRef,
      p.entityTypeUri.trim().toLowerCase(),
      canonicalText(p.canonicalName || p.name),
    ]);
  }
  if (p.kind === 'relationship') {
    return sha256Hex([
      'relationship',
      sourceRef,
      canonicalText(p.subjectCanonical || p.subjectName),
      p.predicateKey.trim().toUpperCase(),
      canonicalText(p.objectCanonical || p.objectName),
    ]);
  }
  return sha256Hex([
    'claim',
    sourceRef,
    canonicalText(p.subjectCanonical || p.subjectName),
    p.predicateKey.trim().toUpperCase(),
    p.literalValueText.trim().toLowerCase(),
  ]);
}

export function normalizeAndDedupeSignals(
  rawSignals: RawExtractedSignal[],
  options: {minConfidence?: number} = {}
): NormalizedSignal[] {
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_SIGNAL_CONFIDENCE;
  const byHash = new Map<string, NormalizedSignal>();

  for (const sig of rawSignals) {
    const confidence = Number(Math.max(0, Math.min(1, sig.confidence)).toFixed(4));
    if (confidence < minConfidence) continue;

    // Canonicalize payload names using existing multilingual normalization
    let normalizedPayload = sig.payload;
    if (sig.payload.kind === 'entity') {
      const name = sig.payload.name.trim();
      if (!name) continue;
      normalizedPayload = {
        ...sig.payload,
        name,
        canonicalName: canonicalText(sig.payload.canonicalName || name),
      };
    } else if (sig.payload.kind === 'relationship') {
      const subj = sig.payload.subjectName.trim();
      const obj = sig.payload.objectName.trim();
      if (!subj || !obj) continue;
      normalizedPayload = {
        ...sig.payload,
        subjectName: subj,
        subjectCanonical: canonicalText(sig.payload.subjectCanonical || subj),
        predicateKey: sig.payload.predicateKey.trim().toUpperCase(),
        objectName: obj,
        objectCanonical: canonicalText(sig.payload.objectCanonical || obj),
      };
    } else {
      const subj = sig.payload.subjectName.trim();
      const lit = sig.payload.literalValueText.trim();
      if (!subj || !lit) continue;
      normalizedPayload = {
        ...sig.payload,
        subjectName: subj,
        subjectCanonical: canonicalText(sig.payload.subjectCanonical || subj),
        predicateKey: sig.payload.predicateKey.trim().toUpperCase(),
        literalValueText: lit,
      };
    }

    const candidate: RawExtractedSignal = {
      signalType: sig.signalType,
      confidence,
      payload: normalizedPayload,
    };
    const contentHash = computeSignalContentHash(candidate);
    const existing = byHash.get(contentHash);
    if (!existing) {
      byHash.set(contentHash, {...candidate, contentHash});
      continue;
    }

    // Merge duplicate mentions inside one source: keep higher confidence and richer context
    if (candidate.confidence > existing.confidence) {
      byHash.set(contentHash, {...candidate, contentHash});
    } else if (
      candidate.payload.kind === 'entity' &&
      existing.payload.kind === 'entity' &&
      candidate.payload.context.length > existing.payload.context.length
    ) {
      byHash.set(contentHash, {
        ...existing,
        payload: {
          ...existing.payload,
          context: candidate.payload.context,
        },
      });
    }
  }

  return Array.from(byHash.values()).sort((a, b) => b.confidence - a.confidence);
}
