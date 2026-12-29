/**
 * OriginZero Model Intelligence — Phase 7 Dataset Exporter.
 *
 * Supports JSONL, instruction format, chat conversation format, Q&A format,
 * evaluation format, and lineage manifests.
 */
import crypto from 'node:crypto';
import type {DatasetRecordRecord, DatasetSplit} from './types.ts';

export type ExportFormat = 'jsonl' | 'instruction' | 'chat' | 'qa' | 'evaluation' | 'manifest';

export interface SplitPartitionResult {
  train: DatasetRecordRecord[];
  val: DatasetRecordRecord[];
  selected: DatasetRecordRecord[];
  split: DatasetSplit;
  splitRatio: number;
}

export function normalizeSplitRatio(raw?: number | string | null): number {
  if (raw === undefined || raw === null || raw === '') return 0.9;
  const parsed = typeof raw === 'string' ? Number(raw) : raw;
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 1) {
    return 0.9;
  }
  return Math.round(parsed * 1000) / 1000;
}

function deterministicRecordOrderKey(record: DatasetRecordRecord): string {
  const seed = record.recordId || record.externalId || `${record.prompt}:${record.completion}`;
  return crypto.createHash('sha256').update(seed).digest('hex');
}

/**
 * Deterministic SHA-256 train/val split with zero leakage between partitions.
 * Sorting by SHA-256(recordId || externalId) guarantees identical membership
 * across repeated calls regardless of SQL row order or pagination.
 */
export function splitRecords(
  records: DatasetRecordRecord[],
  split: DatasetSplit = 'all',
  splitRatio = 0.9
): SplitPartitionResult {
  const ratio = normalizeSplitRatio(splitRatio);
  const ordered = [...records].sort((a, b) =>
    deterministicRecordOrderKey(a).localeCompare(deterministicRecordOrderKey(b))
  );

  let trainCount = ordered.length;
  if (ordered.length >= 2) {
    trainCount = Math.round(ordered.length * ratio);
    trainCount = Math.max(1, Math.min(ordered.length - 1, trainCount));
  }

  const train = ordered.slice(0, trainCount);
  const val = ordered.slice(trainCount);
  const selected = split === 'train' ? train : split === 'val' ? val : ordered;
  return {train, val, selected, split, splitRatio: ratio};
}

export function convertToAlpacaJson(records: DatasetRecordRecord[]): string {
  const payload = records.map((r) => ({
    instruction: r.prompt,
    input: r.context ?? '',
    output: r.completion,
  }));
  return JSON.stringify(payload, null, 2);
}

export function convertToShareGptJson(records: DatasetRecordRecord[]): string {
  const payload = records.map((r) => ({
    conversations: [
      {
        from: 'human',
        value: r.context ? `${r.prompt}\n\nContext:\n${r.context}` : r.prompt,
      },
      {
        from: 'gpt',
        value: r.completion,
      },
    ],
  }));
  return JSON.stringify(payload, null, 2);
}

export class DatasetExporter {
  splitRecords(
    records: DatasetRecordRecord[],
    split: DatasetSplit = 'all',
    splitRatio = 0.9
  ): SplitPartitionResult {
    return splitRecords(records, split, splitRatio);
  }

  exportDataset(
    records: DatasetRecordRecord[],
    format: ExportFormat,
    manifestMeta: Record<string, unknown> = {},
    options?: {split?: DatasetSplit; splitRatio?: number}
  ): {contentType: string; body: string; split: DatasetSplit; splitRatio: number; recordCount: number} {
    const approvedAll = records.filter((r) => r.validationStatus === 'approved');
    const splitMode: DatasetSplit = options?.split ?? 'all';
    const ratio = normalizeSplitRatio(options?.splitRatio);
    const partitioned = splitRecords(approvedAll, splitMode, ratio);
    const approved = partitioned.selected;

    if (format === 'manifest') {
      const manifestPartition = splitRecords(records, splitMode, ratio);
      const verificationBlock =
        manifestMeta.verification && typeof manifestMeta.verification === 'object'
          ? manifestMeta.verification
          : undefined;
      const metaWithoutVerification = {...manifestMeta};
      delete metaWithoutVerification.verification;
      const manifest = {
        generatedAt: new Date().toISOString(),
        totalRecords: records.length,
        approvedRecords: approvedAll.length,
        split: splitMode,
        splitRatio: ratio,
        trainCount: partitioned.train.length,
        valCount: partitioned.val.length,
        meta: metaWithoutVerification,
        ...(verificationBlock ? {verification: verificationBlock} : {}),
        records: manifestPartition.selected.map((r) => ({
          recordId: r.recordId,
          externalId: r.externalId,
          validationStatus: r.validationStatus,
          generationSource: r.generationSource ?? 'space',
          qualityScore: r.qualityScores.overallScore,
          ...(r.sourceLicense ? {sourceLicense: r.sourceLicense, licenseSource: r.licenseSource ?? 'unknown'} : {}),
          sourceLineage: r.sourceMetadata,
        })),
      };
      return {
        contentType: 'application/json',
        body: JSON.stringify(manifest, null, 2),
        split: splitMode,
        splitRatio: ratio,
        recordCount: manifest.records.length,
      };
    }

    if (format === 'jsonl' || format === 'evaluation') {
      const lines = approved.map((r) =>
        JSON.stringify({
          id: r.externalId,
          prompt: r.prompt,
          completion: r.completion,
          context: r.context,
          generationSource: r.generationSource ?? 'space',
          lineage: r.sourceMetadata,
          quality: r.qualityScores.overallScore,
        })
      );
      return {
        contentType: 'application/x-jsonlines',
        body: lines.join('\n') + (lines.length ? '\n' : ''),
        split: splitMode,
        splitRatio: ratio,
        recordCount: approved.length,
      };
    }

    if (format === 'instruction') {
      return {
        contentType: 'application/json',
        body: convertToAlpacaJson(approved),
        split: splitMode,
        splitRatio: ratio,
        recordCount: approved.length,
      };
    }

    if (format === 'chat') {
      const formatted = approved.map((r) => ({
        messages: [
          {role: 'user', content: r.prompt},
          {role: 'assistant', content: r.completion},
        ],
      }));
      return {
        contentType: 'application/json',
        body: JSON.stringify(formatted, null, 2),
        split: splitMode,
        splitRatio: ratio,
        recordCount: approved.length,
      };
    }

    // Default Q&A
    const formatted = approved.map((r) => ({
      question: r.prompt,
      answer: r.completion,
      source: r.sourceMetadata.sourceFilename,
    }));
    return {
      contentType: 'application/json',
      body: JSON.stringify(formatted, null, 2),
      split: splitMode,
      splitRatio: ratio,
      recordCount: approved.length,
    };
  }
}
