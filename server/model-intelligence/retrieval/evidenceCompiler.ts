/**
 * OriginZero Model Intelligence — Verifiable Evidence Compiler.
 *
 * Reuses the existing EvidenceService (`mi_evidence_records`) while strictly
 * verifying source SHA-256 lineage against `mi_artifact_versions` and never
 * inventing page numbers or citations.
 *
 * For `REDACTED` documents whose chunks are synthesized in memory from redacted
 * blocks, raw text is never stored; lineage records point directly to the real
 * artifact, version SHA-256, extraction ID, and redacted block IDs.
 */
import crypto from 'node:crypto';
import type {EvidenceService, HitEvidenceInput} from '../evidence/evidenceService.ts';
import type {RetrievalStore} from './retrievalStore.ts';
import type {
  GovernedEvidenceRef,
  IntelligenceChunk,
  StructuredCellMatch,
} from './types.ts';

export interface CompilableHit {
  chunk: IntelligenceChunk;
  artifactFilename: string;
  artifactCategory: string;
  artifactFileExtension: string;
  artifactMetadata: Record<string, unknown>;
  matchedCells: StructuredCellMatch[];
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  retrievalMethod: string;
  scores: {
    finalScore: number;
    keywordScore?: number;
    semanticScore?: number;
    structuredScore?: number;
  };
}

export class EvidenceCompiler {
  private readonly store: RetrievalStore;
  private readonly evidenceService: EvidenceService;

  constructor(store: RetrievalStore, evidenceService: EvidenceService) {
    this.store = store;
    this.evidenceService = evidenceService;
  }

  async compile(input: {
    tenantId: string;
    queryText: string;
    hits: CompilableHit[];
  }): Promise<GovernedEvidenceRef[]> {
    if (input.hits.length === 0) return [];

    const versionIds = Array.from(new Set(input.hits.map((h) => h.chunk.artifactVersionId)));
    const shaMap = await this.store.getArtifactVersionSha256Map(input.tenantId, versionIds);

    // Only non-redacted hits have guaranteed FK rows in mi_chunks
    const persistableInputs: HitEvidenceInput[] = [];
    const persistableIndices: number[] = [];

    input.hits.forEach((h, idx) => {
      if (h.governanceRepresentation === 'included' && !h.chunk.chunkId.startsWith('chk_red_')) {
        persistableIndices.push(idx);
        persistableInputs.push({
          candidate: {
            chunk: h.chunk,
            artifactFilename: h.artifactFilename,
            artifactCategory: h.artifactCategory,
            artifactFileExtension: h.artifactFileExtension,
            artifactMetadata: h.artifactMetadata,
            score: h.scores.finalScore,
          },
          matchedCells: h.matchedCells,
          retrievalMethod: h.retrievalMethod,
          scores: h.scores,
          classification: 'SOURCE_EXPLICIT',
        });
      }
    });

    const persistedMap = new Map<number, string>();
    if (persistableInputs.length > 0) {
      const saved = await this.evidenceService.createAndPersistHitsEvidence({
        tenantId: input.tenantId,
        queryText: input.queryText,
        hits: persistableInputs,
      });
      saved.forEach((rec, sIdx) => {
        persistedMap.set(persistableIndices[sIdx], rec.evidenceId);
      });
    }

    return input.hits.map((h, idx) => {
      const ch = h.chunk;
      const sourceSha256 = shaMap.get(ch.artifactVersionId) ?? '';
      const firstPage =
        Array.isArray(ch.pageNumbers) &&
        ch.pageNumbers.length > 0 &&
        Number.isFinite(ch.pageNumbers[0])
          ? Number(ch.pageNumbers[0])
          : null;

      const evidenceId =
        persistedMap.get(idx) ??
        `ev_red_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

      const verified = Boolean(
        sourceSha256 &&
          ch.artifactId &&
          ch.artifactVersionId &&
          ch.extractionId &&
          ch.sourceBlockIds.length > 0
      );

      return {
        evidenceId,
        artifactId: ch.artifactId,
        artifactVersionId: ch.artifactVersionId,
        sourceSha256,
        extractionId: ch.extractionId,
        chunkId: ch.chunkId,
        blockIds: [...ch.sourceBlockIds],
        pageNumber: firstPage,
        sourcePosition: typeof ch.chunkIndex === 'number' ? ch.chunkIndex : null,
        spaceId: h.spaceId,
        governanceRepresentation: h.governanceRepresentation,
        isTrainingBlocked: h.isTrainingBlocked,
        verified,
      };
    });
  }
}
