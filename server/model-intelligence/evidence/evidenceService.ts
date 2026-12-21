/**
 * OriginZero Model Intelligence — Evidence & Provenance Record Service.
 *
 * Restores full provenance chain persistence (`mi_evidence_records`) referenced by
 * server.ts, IndexingService, and Retrieval tests. Never fabricates page numbers:
 * `pageNumber` is strictly `null` when unavailable.
 */
import crypto from 'node:crypto';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import type {
  EvidenceRecord,
  IntelligenceChunk,
  ProvenanceClassification,
  StructuredCellMatch,
} from '../types/retrievalTypes.ts';

export interface HitEvidenceInput {
  candidate: {
    chunk: IntelligenceChunk;
    artifactFilename?: string;
    artifactCategory?: string;
    artifactFileExtension?: string;
    artifactMetadata?: Record<string, unknown>;
    score?: number;
  };
  matchedCells: StructuredCellMatch[];
  retrievalMethod: string;
  scores: {
    finalScore: number;
    keywordScore?: number;
    semanticScore?: number;
    structuredScore?: number;
  };
  classification?: ProvenanceClassification;
}

export class EvidenceService {
  private readonly store: RetrievalStore;

  constructor(store: RetrievalStore) {
    this.store = store;
  }

  async createAndPersistHitsEvidence(input: {
    tenantId: string;
    queryText: string | null;
    hits: HitEvidenceInput[];
  }): Promise<EvidenceRecord[]> {
    const now = new Date().toISOString();
    const records: EvidenceRecord[] = input.hits.map((hit) => {
      const {chunk} = hit.candidate;
      const firstPage =
        Array.isArray(chunk.pageNumbers) &&
        chunk.pageNumbers.length > 0 &&
        Number.isFinite(chunk.pageNumbers[0])
          ? Number(chunk.pageNumbers[0])
          : null;
      const firstCell = hit.matchedCells[0];

      return {
        evidenceId: `ev_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        tenantId: input.tenantId,
        queryText: input.queryText,
        retrievalMethod: hit.retrievalMethod,
        rankingScore: hit.scores.finalScore,
        artifactId: chunk.artifactId,
        artifactVersionId: chunk.artifactVersionId,
        extractionId: chunk.extractionId,
        chunkId: chunk.chunkId,
        documentVersion: chunk.documentVersion,
        blockIds: [...chunk.sourceBlockIds],
        pageNumber: firstPage,
        sectionHeading: chunk.sectionHeading ?? null,
        tableRowIndex: firstCell ? firstCell.rowIndex : null,
        tableColumnName: firstCell ? firstCell.columnName : null,
        sourceText: chunk.contentText,
        classification: hit.classification ?? 'SOURCE_EXPLICIT',
        evidenceMetadata: {
          artifactFilename: hit.candidate.artifactFilename ?? null,
          artifactCategory: hit.candidate.artifactCategory ?? null,
          artifactFileExtension: hit.candidate.artifactFileExtension ?? null,
          scores: hit.scores,
          matchedCellsCount: hit.matchedCells.length,
        },
        createdAt: now,
      };
    });

    if (records.length > 0) {
      await this.store.saveEvidenceRecords(records);
    }
    return records;
  }

  async getEvidenceById(tenantId: string, evidenceId: string) {
    return this.store.getEvidenceById(tenantId, evidenceId);
  }
}
