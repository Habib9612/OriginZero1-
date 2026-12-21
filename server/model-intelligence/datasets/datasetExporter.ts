/**
 * OriginZero Model Intelligence — Phase 7 Dataset Exporter.
 *
 * Supports JSONL, instruction format, chat conversation format, Q&A format,
 * evaluation format, and lineage manifests.
 */
import type {DatasetRecordRecord} from './types.ts';

export type ExportFormat = 'jsonl' | 'instruction' | 'chat' | 'qa' | 'evaluation' | 'manifest';

export class DatasetExporter {
  exportDataset(
    records: DatasetRecordRecord[],
    format: ExportFormat,
    manifestMeta: Record<string, unknown> = {}
  ): {contentType: string; body: string} {
    const approved = records.filter((r) => r.validationStatus === 'approved');

    if (format === 'manifest') {
      const manifest = {
        generatedAt: new Date().toISOString(),
        totalRecords: records.length,
        approvedRecords: approved.length,
        meta: manifestMeta,
        records: records.map((r) => ({
          recordId: r.recordId,
          externalId: r.externalId,
          validationStatus: r.validationStatus,
          qualityScore: r.qualityScores.overallScore,
          sourceLineage: r.sourceMetadata,
        })),
      };
      return {contentType: 'application/json', body: JSON.stringify(manifest, null, 2)};
    }

    if (format === 'jsonl' || format === 'evaluation') {
      const lines = approved.map((r) =>
        JSON.stringify({
          id: r.externalId,
          prompt: r.prompt,
          completion: r.completion,
          context: r.context,
          lineage: r.sourceMetadata,
          quality: r.qualityScores.overallScore,
        })
      );
      return {contentType: 'application/x-jsonlines', body: lines.join('\n') + (lines.length ? '\n' : '')};
    }

    if (format === 'instruction') {
      const formatted = approved.map((r) => ({
        instruction: r.prompt,
        input: r.context ?? '',
        output: r.completion,
      }));
      return {contentType: 'application/json', body: JSON.stringify(formatted, null, 2)};
    }

    if (format === 'chat') {
      const formatted = approved.map((r) => ({
        messages: [
          {role: 'user', content: r.prompt},
          {role: 'assistant', content: r.completion},
        ],
      }));
      return {contentType: 'application/json', body: JSON.stringify(formatted, null, 2)};
    }

    // Default Q&A
    const formatted = approved.map((r) => ({
      question: r.prompt,
      answer: r.completion,
      source: r.sourceMetadata.sourceFilename,
    }));
    return {contentType: 'application/json', body: JSON.stringify(formatted, null, 2)};
  }
}
