/**
 * OriginZero Temporal Intelligence — Deterministic Change Detection & Evidence Engine.
 *
 * All change records are backed by exact previous/current snapshot IDs, content hashes,
 * and verbatim text excerpts. Supplemental Jaccard similarity never invents or replaces
 * deterministic evidence.
 */
import crypto from 'node:crypto';
import {
  type ExtractedPrice,
  type TemporalChangeRecord,
  type TemporalChangeType,
  type TemporalComparisonResult,
  type TemporalDetectionMethod,
  type TemporalMetadataDiff,
  type TemporalObservationWindow,
  type TemporalPassageDiff,
  type TemporalSeverity,
  type TemporalSnapshot,
} from './types.ts';

const SEVERITY_RANK: Record<TemporalSeverity, number> = {
  insignificant: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function maxSeverity(a: TemporalSeverity, b: TemporalSeverity): TemporalSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

/**
 * Supplemental deterministic bigram Jaccard similarity in [0, 1].
 * Never used to invent changes — only provides a numeric similarity indicator.
 */
export function computeTextSimilarity(a: string, b: string): number {
  const tokensA = a.toLowerCase().split(/\s+/).filter(Boolean);
  const tokensB = b.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set<string>();
  const setB = new Set<string>();
  for (let i = 0; i < tokensA.length; i++) {
    setA.add(tokensA[i]);
    if (i < tokensA.length - 1) setA.add(`${tokensA[i]} ${tokensA[i + 1]}`);
  }
  for (let i = 0; i < tokensB.length; i++) {
    setB.add(tokensB[i]);
    if (i < tokensB.length - 1) setB.add(`${tokensB[i]} ${tokensB[i + 1]}`);
  }

  let intersection = 0;
  for (const g of setA) {
    if (setB.has(g)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 1 : Math.round((intersection / union) * 1000) / 1000;
}

function splitBlocks(normalized: string): string[] {
  return (normalized || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * Deterministic line/paragraph LCS diff with adjacent removed+added pairing
 * classified as paragraph_modified when lines share meaningful overlap.
 */
function diffBlocks(
  prevBlocks: string[],
  currBlocks: string[]
): {
  added: TemporalPassageDiff[];
  removed: TemporalPassageDiff[];
  modified: TemporalPassageDiff[];
} {
  // Cap matrix size for huge docs by falling back to multiset anchor matching above 400x400
  const maxMatrix = 400;
  const rawRemoved: Array<{index: number; text: string}> = [];
  const rawAdded: Array<{index: number; text: string}> = [];

  if (prevBlocks.length <= maxMatrix && currBlocks.length <= maxMatrix) {
    const m = prevBlocks.length;
    const n = currBlocks.length;
    const dp: Uint16Array[] = Array.from({length: m + 1}, () => new Uint16Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i];
      const next = dp[i + 1];
      for (let j = n - 1; j >= 0; j--) {
        if (prevBlocks[i] === currBlocks[j]) {
          row[j] = next[j + 1] + 1;
        } else {
          row[j] = next[j] >= row[j + 1] ? next[j] : row[j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (prevBlocks[i] === currBlocks[j]) {
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        rawRemoved.push({index: i, text: prevBlocks[i]});
        i++;
      } else {
        rawAdded.push({index: j, text: currBlocks[j]});
        j++;
      }
    }
    while (i < m) {
      rawRemoved.push({index: i, text: prevBlocks[i]});
      i++;
    }
    while (j < n) {
      rawAdded.push({index: j, text: currBlocks[j]});
      j++;
    }
  } else {
    const prevCounts = new Map<string, number>();
    const currCounts = new Map<string, number>();
    for (const b of prevBlocks) prevCounts.set(b, (prevCounts.get(b) ?? 0) + 1);
    for (const b of currBlocks) currCounts.set(b, (currCounts.get(b) ?? 0) + 1);

    const seenPrev = new Map<string, number>();
    prevBlocks.forEach((b, idx) => {
      const seen = (seenPrev.get(b) ?? 0) + 1;
      seenPrev.set(b, seen);
      if (seen > (currCounts.get(b) ?? 0)) rawRemoved.push({index: idx, text: b});
    });

    const seenCurr = new Map<string, number>();
    currBlocks.forEach((b, idx) => {
      const seen = (seenCurr.get(b) ?? 0) + 1;
      seenCurr.set(b, seen);
      if (seen > (prevCounts.get(b) ?? 0)) rawAdded.push({index: idx, text: b});
    });
  }

  // Pair removed+added blocks with meaningful similarity (>= 0.25) as paragraph_modified
  const modified: TemporalPassageDiff[] = [];
  const usedAdded = new Set<number>();
  const removed: TemporalPassageDiff[] = [];

  for (const rem of rawRemoved) {
    let bestIdx = -1;
    let bestSim = 0;
    for (let aIdx = 0; aIdx < rawAdded.length; aIdx++) {
      if (usedAdded.has(aIdx)) continue;
      const sim = computeTextSimilarity(rem.text, rawAdded[aIdx].text);
      if (sim >= 0.25 && sim > bestSim) {
        bestSim = sim;
        bestIdx = aIdx;
      }
    }
    if (bestIdx >= 0) {
      usedAdded.add(bestIdx);
      modified.push({
        kind: 'modified',
        previousIndex: rem.index,
        currentIndex: rawAdded[bestIdx].index,
        previousText: rem.text,
        currentText: rawAdded[bestIdx].text,
      });
    } else {
      removed.push({
        kind: 'removed',
        previousIndex: rem.index,
        currentIndex: null,
        previousText: rem.text,
        currentText: '',
      });
    }
  }

  const added: TemporalPassageDiff[] = rawAdded
    .filter((_, idx) => !usedAdded.has(idx))
    .map((a) => ({
      kind: 'added',
      previousIndex: null,
      currentIndex: a.index,
      previousText: '',
      currentText: a.text,
    }));

  return {added, removed, modified};
}

function diffMetadata(
  prev: TemporalSnapshot['metadata'],
  curr: TemporalSnapshot['metadata']
): TemporalMetadataDiff[] {
  const fields = [
    'description',
    'author',
    'canonicalUrl',
    'language',
    'publishedTime',
    'modifiedTime',
    'siteName',
    'keywords',
  ] as const;

  const diffs: TemporalMetadataDiff[] = [];
  for (const field of fields) {
    const pVal = prev?.[field];
    const cVal = curr?.[field];
    const pStr = Array.isArray(pVal) ? pVal.join(', ') : pVal ? String(pVal) : null;
    const cStr = Array.isArray(cVal) ? cVal.join(', ') : cVal ? String(cVal) : null;
    if ((pStr || null) !== (cStr || null)) {
      diffs.push({field, previousValue: pStr, currentValue: cStr});
    }
  }
  return diffs;
}

function diffPrices(
  prevPrices: ExtractedPrice[] = [],
  currPrices: ExtractedPrice[] = []
): TemporalComparisonResult['pricingChanges'] {
  const changes: TemporalComparisonResult['pricingChanges'] = [];
  const normalizeKey = (p: ExtractedPrice) => `${p.currency}:${p.period || 'once'}`;
  const sig = (p: ExtractedPrice) => `${p.currency}:${p.amount}:${p.period || 'once'}`;

  const prevSet = new Set(prevPrices.map(sig));
  const currSet = new Set(currPrices.map(sig));

  const removedOnly = prevPrices.filter((p) => !currSet.has(sig(p)));
  const addedOnly = currPrices.filter((p) => !prevSet.has(sig(p)));
  const usedAdded = new Set<number>();

  for (const rem of removedOnly) {
    // Prefer matching same currency+period, then same currency
    let matchIdx = addedOnly.findIndex(
      (a, idx) => !usedAdded.has(idx) && normalizeKey(a) === normalizeKey(rem)
    );
    if (matchIdx < 0) {
      matchIdx = addedOnly.findIndex(
        (a, idx) => !usedAdded.has(idx) && a.currency === rem.currency
      );
    }
    if (matchIdx >= 0) {
      usedAdded.add(matchIdx);
      const cur = addedOnly[matchIdx];
      changes.push({
        kind: 'modified',
        previous: rem,
        current: cur,
        evidenceText: `Price changed from ${rem.raw} to ${cur.raw}`,
      });
    } else {
      changes.push({
        kind: 'removed',
        previous: rem,
        current: null,
        evidenceText: `Price removed: ${rem.raw} (${rem.context})`,
      });
    }
  }

  addedOnly.forEach((cur, idx) => {
    if (!usedAdded.has(idx)) {
      changes.push({
        kind: 'added',
        previous: null,
        current: cur,
        evidenceText: `Price added: ${cur.raw} (${cur.context})`,
      });
    }
  });

  return changes;
}

function diffFeatures(
  prevFeatures: string[] = [],
  currFeatures: string[] = []
): TemporalComparisonResult['featureChanges'] {
  const prevSet = new Set(prevFeatures.map((f) => f.toLowerCase()));
  const currSet = new Set(currFeatures.map((f) => f.toLowerCase()));
  const changes: TemporalComparisonResult['featureChanges'] = [];

  for (const f of currFeatures) {
    if (!prevSet.has(f.toLowerCase())) {
      changes.push({kind: 'added', text: f});
    }
  }
  for (const f of prevFeatures) {
    if (!currSet.has(f.toLowerCase())) {
      changes.push({kind: 'removed', text: f});
    }
  }
  return changes;
}

export function buildObservationWindow(
  previousSnapshotCapturedAt: string | null,
  currentSnapshotCapturedAt: string,
  lastObservedUnchangedAt: string | null
): TemporalObservationWindow {
  const latestObservedAt = currentSnapshotCapturedAt;
  const earliestPossibleAt = lastObservedUnchangedAt ?? previousSnapshotCapturedAt;

  return {
    firstObservedAt: currentSnapshotCapturedAt,
    lastObservedUnchangedAt: earliestPossibleAt,
    estimatedChangeInterval: {
      earliestPossibleAt,
      latestObservedAt,
      exactTimestampKnown: false,
      note: earliestPossibleAt
        ? `Exact change time cannot be determined from snapshots alone. Change occurred between ${earliestPossibleAt} and ${latestObservedAt}.`
        : 'Only one snapshot exists; no prior unchanged baseline is available.',
    },
  };
}

/**
 * Compares two immutable snapshots deterministically and generates
 * reproducible, evidence-backed change records.
 */
export function compareSnapshots(
  previous: TemporalSnapshot,
  current: TemporalSnapshot,
  options: {
    monitorId?: string | null;
    lastObservedUnchangedAt?: string | null;
    ignoredNoiseCount?: number;
    detectedAt?: string;
  } = {}
): TemporalComparisonResult {
  const detectedAt = options.detectedAt ?? new Date().toISOString();
  const prevNorm = previous.normalizedContent || '';
  const currNorm = current.normalizedContent || '';
  const observationWindow = buildObservationWindow(
    previous.capturedAt,
    current.capturedAt,
    options.lastObservedUnchangedAt ?? previous.capturedAt
  );

  const prevBlocks = splitBlocks(prevNorm);
  const currBlocks = splitBlocks(currNorm);
  const blockDiff = diffBlocks(prevBlocks, currBlocks);
  const metadataDifferences = diffMetadata(previous.metadata, current.metadata);
  const pricingChanges = diffPrices(previous.metadata?.prices, current.metadata?.prices);
  const featureChanges = diffFeatures(previous.metadata?.features, current.metadata?.features);

  const prevSdDigest = previous.metadata?.structuredDataDigest ?? null;
  const currSdDigest = current.metadata?.structuredDataDigest ?? null;
  const structuredDataChanged = prevSdDigest !== currSdDigest;

  const titleChanged = (previous.title || '').trim() !== (current.title || '').trim();
  const rawIdentical = previous.contentHash === current.contentHash;
  const normalizedIdentical = previous.normalizedHash === current.normalizedHash;

  const similarityScore = normalizedIdentical ? 1 : computeTextSimilarity(prevNorm, currNorm);
  const changes: TemporalChangeRecord[] = [];
  let overallSeverity: TemporalSeverity = 'insignificant';

  const pushChange = (params: {
    changeType: TemporalChangeType;
    severity: TemporalSeverity;
    summary: string;
    previousText: string;
    currentText: string;
    detectionMethod: TemporalDetectionMethod;
    field?: string;
  }) => {
    overallSeverity = maxSeverity(overallSeverity, params.severity);
    changes.push({
      changeId: `chg_${crypto.randomUUID().slice(0, 12)}`,
      tenantId: current.tenantId,
      projectId: current.projectId ?? null,
      monitorId: options.monitorId ?? null,
      canonicalUrl: current.canonicalUrl,
      previousSnapshotId: previous.snapshotId,
      currentSnapshotId: current.snapshotId,
      changeType: params.changeType,
      severity: params.severity,
      summary: params.summary,
      firstObservedAt: observationWindow.firstObservedAt,
      lastObservedUnchangedAt: observationWindow.lastObservedUnchangedAt,
      estimatedIntervalEarliest: observationWindow.estimatedChangeInterval.earliestPossibleAt,
      estimatedIntervalLatest: observationWindow.estimatedChangeInterval.latestObservedAt,
      similarityScore,
      evidence: {
        previousSnapshotId: previous.snapshotId,
        currentSnapshotId: current.snapshotId,
        previousContentHash: previous.contentHash,
        currentContentHash: current.contentHash,
        previousText: params.previousText.slice(0, 2000),
        currentText: params.currentText.slice(0, 2000),
        detectionMethod: params.detectionMethod,
        detectedAt,
        reproducibleFromSnapshots: true,
        ...(params.field ? {field: params.field} : {}),
      },
      detectedAt,
    });
  };

  // 1. Pricing changes (highest business priority)
  for (const pc of pricingChanges) {
    const severity: TemporalSeverity = pc.kind === 'modified' ? 'critical' : 'high';
    pushChange({
      changeType: 'pricing_changed',
      severity,
      summary: pc.evidenceText,
      previousText: pc.previous ? `${pc.previous.raw} — ${pc.previous.context}` : '',
      currentText: pc.current ? `${pc.current.raw} — ${pc.current.context}` : '',
      detectionMethod: 'deterministic_pricing',
      field: 'pricing',
    });
  }

  // 2. Title change
  if (titleChanged) {
    pushChange({
      changeType: 'title_changed',
      severity: 'medium',
      summary: `Title changed from "${previous.title || '(empty)'}" to "${current.title || '(empty)'}"`,
      previousText: previous.title || '',
      currentText: current.title || '',
      detectionMethod: 'deterministic_title',
      field: 'title',
    });
  }

  // 3. Metadata changes
  for (const md of metadataDifferences) {
    const severity: TemporalSeverity =
      md.field === 'description' || md.field === 'canonicalUrl' ? 'medium' : 'low';
    pushChange({
      changeType: 'metadata_changed',
      severity,
      summary: `Metadata field "${md.field}" changed.`,
      previousText: md.previousValue || '',
      currentText: md.currentValue || '',
      detectionMethod: 'deterministic_metadata',
      field: md.field,
    });
  }

  // 4. Structured data (JSON-LD) change
  if (structuredDataChanged) {
    pushChange({
      changeType: 'structured_data_changed',
      severity: 'medium',
      summary: `Structured data (JSON-LD) changed (${(previous.metadata?.structuredDataTypes || []).join(', ') || 'none'} → ${(current.metadata?.structuredDataTypes || []).join(', ') || 'none'}).`,
      previousText: prevSdDigest ? `sha256:${prevSdDigest} [${(previous.metadata?.structuredDataTypes || []).join(', ')}]` : '',
      currentText: currSdDigest ? `sha256:${currSdDigest} [${(current.metadata?.structuredDataTypes || []).join(', ')}]` : '',
      detectionMethod: 'deterministic_structured_data',
      field: 'structuredData',
    });
  }

  // 5. Product / feature line changes
  for (const fc of featureChanges.slice(0, 12)) {
    pushChange({
      changeType: 'feature_changed',
      severity: 'medium',
      summary: fc.kind === 'added' ? `Feature/item added: ${fc.text.slice(0, 120)}` : `Feature/item removed: ${fc.text.slice(0, 120)}`,
      previousText: fc.kind === 'removed' ? fc.text : '',
      currentText: fc.kind === 'added' ? fc.text : '',
      detectionMethod: 'deterministic_feature',
      field: 'features',
    });
  }

  // 6. Paragraph modifications (avoid duplicate if already identical to normalized)
  for (const mod of blockDiff.modified.slice(0, 25)) {
    pushChange({
      changeType: 'paragraph_modified',
      severity: mod.previousText.length > 160 || mod.currentText.length > 160 ? 'medium' : 'low',
      summary: `Paragraph modified (${mod.previousText.length} → ${mod.currentText.length} chars).`,
      previousText: mod.previousText,
      currentText: mod.currentText,
      detectionMethod: 'deterministic_diff',
    });
  }

  // 7. Added passages
  for (const add of blockDiff.added.slice(0, 25)) {
    pushChange({
      changeType: 'content_added',
      severity: add.currentText.length > 200 ? 'medium' : 'low',
      summary: `Content added (${add.currentText.length} chars).`,
      previousText: '',
      currentText: add.currentText,
      detectionMethod: 'deterministic_diff',
    });
  }

  // 8. Removed passages
  const removedChars = blockDiff.removed.reduce((sum, r) => sum + r.previousText.length, 0);
  const prevTotalChars = Math.max(1, prevNorm.length);
  const removalRatio = removedChars / prevTotalChars;

  for (const rem of blockDiff.removed.slice(0, 25)) {
    const severity: TemporalSeverity =
      removalRatio >= 0.4 ? 'high' : rem.previousText.length > 200 ? 'medium' : 'low';
    pushChange({
      changeType: 'content_removed',
      severity,
      summary: `Content removed (${rem.previousText.length} chars).`,
      previousText: rem.previousText,
      currentText: '',
      detectionMethod: 'deterministic_diff',
    });
  }

  const substantiveChangesCount = changes.length;
  const insignificantOnly = !rawIdentical && normalizedIdentical && substantiveChangesCount === 0;

  return {
    canonicalUrl: current.canonicalUrl,
    previousSnapshot: stripContent(previous),
    currentSnapshot: stripContent(current),
    identical: rawIdentical && !titleChanged && metadataDifferences.length === 0 && !structuredDataChanged,
    insignificantOnly,
    overallSeverity,
    similarityScore,
    observationWindow,
    addedPassages: blockDiff.added,
    removedPassages: blockDiff.removed,
    modifiedPassages: blockDiff.modified,
    metadataDifferences,
    pricingChanges,
    featureChanges,
    structuredDataChanged,
    changes,
    ignoredNoiseCount: options.ignoredNoiseCount ?? 0,
    comparedAt: detectedAt,
  };
}

function stripContent(snap: TemporalSnapshot) {
  const {extractedContent: _e, normalizedContent: _n, rawHtml: _r, ...summary} = snap;
  return summary;
}

/**
 * Formats a comparison result cleanly as Markdown for export.
 */
export function formatComparisonAsMarkdown(cmp: TemporalComparisonResult): string {
  const lines: string[] = [
    `# Temporal Comparison: ${cmp.canonicalUrl}`,
    '',
    `- **Previous Snapshot**: \`${cmp.previousSnapshot.snapshotId}\` (${cmp.previousSnapshot.capturedAt})`,
    `- **Current Snapshot**: \`${cmp.currentSnapshot.snapshotId}\` (${cmp.currentSnapshot.capturedAt})`,
    `- **Overall Severity**: **${cmp.overallSeverity.toUpperCase()}**`,
    `- **Similarity Score**: ${(cmp.similarityScore * 100).toFixed(1)}% (supplemental deterministic Jaccard)`,
    `- **Identical**: ${cmp.identical ? 'Yes' : 'No'}${cmp.insignificantOnly ? ' (whitespace/dynamic timestamp differences ignored)' : ''}`,
    `- **First Observed**: ${cmp.observationWindow.firstObservedAt}`,
    `- **Last Observed Unchanged**: ${cmp.observationWindow.lastObservedUnchangedAt ?? 'N/A'}`,
    `- **Interval Note**: ${cmp.observationWindow.estimatedChangeInterval.note}`,
    '',
  ];

  if (cmp.pricingChanges.length > 0) {
    lines.push('## Pricing Changes', '');
    for (const p of cmp.pricingChanges) {
      lines.push(`- **${p.kind.toUpperCase()}**: ${p.evidenceText}`);
    }
    lines.push('');
  }

  if (cmp.metadataDifferences.length > 0) {
    lines.push('## Metadata Differences', '');
    for (const m of cmp.metadataDifferences) {
      lines.push(`- **${m.field}**: \`${m.previousValue ?? '(none)'}\` → \`${m.currentValue ?? '(none)'}\``);
    }
    lines.push('');
  }

  if (cmp.modifiedPassages.length > 0) {
    lines.push('## Modified Passages', '');
    for (const mod of cmp.modifiedPassages) {
      lines.push(`- **Before**: ${mod.previousText}`, `  **After**: ${mod.currentText}`, '');
    }
  }

  if (cmp.addedPassages.length > 0) {
    lines.push('## Added Passages', '');
    for (const add of cmp.addedPassages) {
      lines.push(`- + ${add.currentText}`);
    }
    lines.push('');
  }

  if (cmp.removedPassages.length > 0) {
    lines.push('## Removed Passages', '');
    for (const rem of cmp.removedPassages) {
      lines.push(`- - ${rem.previousText}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
