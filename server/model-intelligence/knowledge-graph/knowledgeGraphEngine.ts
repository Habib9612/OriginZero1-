/**
 * OriginZero Model Intelligence — Knowledge Relationship Engine.
 *
 * Connects entities, specifications, requirements, products, manufacturers,
 * and table values across documents using a tenant-isolated relational graph.
 *
 * Provenance & Truthfulness Rules:
 *  - SOURCE_EXPLICIT: Direct fact present verbatim in a structured table row or explicit field.
 *  - SYSTEM_DERIVED:  Deterministic pattern/heuristic link extracted by system rules.
 *  - MODEL_INFERRED:  AI-suggested link (always enters as `pending_review`, never auto-confirmed).
 *  - HUMAN_CONFIRMED: Explicitly reviewed and confirmed by an authorized human user.
 */
import type {
  IntelligenceChunk,
  KnowledgeEdge,
  KnowledgeEntity,
  ProvenanceClassification,
} from '../types/retrievalTypes.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';

export function normalizeEntityName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\b(inc|corp|corporation|llc|ltd|co)\b\.?/gi, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim();
}

function inferEntityTypeFromHeader(header: string): string {
  const h = header.toLowerCase();
  if (h.includes('company') || h.includes('org') || h.includes('vendor') || h.includes('manufacturer')) {
    return 'organization';
  }
  if (h.includes('component') || h.includes('part') || h.includes('device') || h.includes('chip')) {
    return 'component';
  }
  if (h.includes('product') || h.includes('model') || h.includes('sku')) {
    return 'product';
  }
  if (h.includes('req')) return 'requirement';
  if (h.includes('voltage') || h.includes('price') || h.includes('cost') || h.includes('spec')) {
    return 'specification';
  }
  return 'concept';
}

export class KnowledgeGraphEngine {
  private readonly store: RetrievalStore;

  constructor(store: RetrievalStore) {
    this.store = store;
  }

  async indexChunksIntoGraph(input: {
    tenantId: string;
    artifactId: string;
    artifactVersionId: string;
    extractionId: string;
    artifactFilename: string;
    chunks: IntelligenceChunk[];
  }): Promise<{entitiesCount: number; edgesCount: number}> {
    const entityCache = new Map<string, KnowledgeEntity>();
    const pendingEdges: Array<
      Omit<KnowledgeEdge, 'edgeId' | 'createdAt' | 'reviewedByUserId' | 'reviewedAt'>
    > = [];

    const ensureEntity = async (params: {
      canonicalName: string;
      entityType: string;
      confidence: number;
      classification: ProvenanceClassification;
      attributes?: Record<string, unknown>;
    }): Promise<KnowledgeEntity | null> => {
      const clean = params.canonicalName.trim();
      const norm = normalizeEntityName(clean);
      if (!clean || !norm || norm.length < 2) return null;

      const cacheKey = `${params.entityType}::${norm}`;
      const cached = entityCache.get(cacheKey);
      if (cached) return cached;

      const entity = await this.store.upsertEntity({
        tenantId: input.tenantId,
        canonicalName: clean,
        normalizedName: norm,
        entityType: params.entityType,
        alias: clean,
        attributes: params.attributes,
        confidence: params.confidence,
        classification: params.classification,
      });
      entityCache.set(cacheKey, entity);
      return entity;
    };

    const docEntity = await ensureEntity({
      canonicalName: input.artifactFilename,
      entityType: 'document',
      confidence: 1.0,
      classification: 'SOURCE_EXPLICIT',
      attributes: {artifactId: input.artifactId},
    });

    for (const chunk of input.chunks) {
      const primaryBlockId = chunk.sourceBlockIds[0] ?? null;

      // 1. Structured table extraction -> SOURCE_EXPLICIT entity-attribute relationships
      if (chunk.chunkType === 'table') {
        const headers = Array.isArray(chunk.contentJson?.headers)
          ? (chunk.contentJson.headers as unknown[]).map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(chunk.contentJson?.rows)
          ? (chunk.contentJson.rows as Array<Array<unknown>>)
          : [];

        if (headers.length >= 2 && rows.length > 0) {
          const subjectType = inferEntityTypeFromHeader(headers[0]);
          for (let rIdx = 0; rIdx < rows.length; rIdx++) {
            const row = Array.isArray(rows[rIdx]) ? rows[rIdx] : [];
            const subjectRaw = String(row[0] ?? '').trim();
            if (!subjectRaw) continue;

            const subjectEnt = await ensureEntity({
              canonicalName: subjectRaw,
              entityType: subjectType,
              confidence: chunk.sourceConfidence,
              classification: 'SOURCE_EXPLICIT',
            });
            if (!subjectEnt) continue;

            if (docEntity) {
              pendingEdges.push({
                tenantId: input.tenantId,
                sourceEntityId: subjectEnt.entityId,
                targetEntityId: docEntity.entityId,
                relationType: 'defined_in',
                artifactId: input.artifactId,
                artifactVersionId: input.artifactVersionId,
                extractionId: input.extractionId,
                chunkId: chunk.chunkId,
                blockId: primaryBlockId,
                sourceQuote: `${headers[0]}=${subjectRaw}`,
                confidence: chunk.sourceConfidence,
                classification: 'SOURCE_EXPLICIT',
                reviewStatus: 'unreviewed',
                metadata: {rowIndex: rIdx},
              });
            }

            for (let cIdx = 1; cIdx < Math.min(headers.length, row.length); cIdx++) {
              const colName = headers[cIdx] || `col_${cIdx + 1}`;
              const valStr = String(row[cIdx] ?? '').trim();
              if (!valStr) continue;

              const targetType = inferEntityTypeFromHeader(colName);
              const targetEnt = await ensureEntity({
                canonicalName: `${colName}: ${valStr}`,
                entityType: targetType,
                confidence: chunk.sourceConfidence,
                classification: 'SOURCE_EXPLICIT',
                attributes: {column: colName, value: valStr},
              });
              if (!targetEnt) continue;

              const relType = `has_${colName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
              pendingEdges.push({
                tenantId: input.tenantId,
                sourceEntityId: subjectEnt.entityId,
                targetEntityId: targetEnt.entityId,
                relationType: relType,
                artifactId: input.artifactId,
                artifactVersionId: input.artifactVersionId,
                extractionId: input.extractionId,
                chunkId: chunk.chunkId,
                blockId: primaryBlockId,
                sourceQuote: `${headers[0]}=${subjectRaw} | ${colName}=${valStr}`,
                confidence: chunk.sourceConfidence,
                classification: 'SOURCE_EXPLICIT',
                reviewStatus: 'unreviewed',
                metadata: {rowIndex: rIdx, columnName: colName, value: valStr},
              });
            }
          }
        }
      }

      // 2. Key-value & manufacturer/product cues in text -> SYSTEM_DERIVED
      const text = chunk.contentText;
      const mfgPattern =
        /\b([A-Z][A-Za-z0-9_-]{1,40}(?:\s+[A-Z0-9][A-Za-z0-9_-]{0,20})?)\s+(?:is\s+manufactured\s+by|manufactured\s+by|produced\s+by|built\s+by)\s+([A-Z][A-Za-z0-9&.,\s-]{2,50}?)(?=[.,;\n]|$)/g;
      let match: RegExpExecArray | null;
      while ((match = mfgPattern.exec(text)) !== null) {
        const product = match[1].trim();
        const manufacturer = match[2].trim();
        const prodEnt = await ensureEntity({
          canonicalName: product,
          entityType: 'product',
          confidence: 0.85,
          classification: 'SYSTEM_DERIVED',
        });
        const mfgEnt = await ensureEntity({
          canonicalName: manufacturer,
          entityType: 'organization',
          confidence: 0.85,
          classification: 'SYSTEM_DERIVED',
        });
        if (prodEnt && mfgEnt) {
          pendingEdges.push({
            tenantId: input.tenantId,
            sourceEntityId: prodEnt.entityId,
            targetEntityId: mfgEnt.entityId,
            relationType: 'manufactured_by',
            artifactId: input.artifactId,
            artifactVersionId: input.artifactVersionId,
            extractionId: input.extractionId,
            chunkId: chunk.chunkId,
            blockId: primaryBlockId,
            sourceQuote: match[0].slice(0, 240),
            confidence: 0.85,
            classification: 'SYSTEM_DERIVED',
            reviewStatus: 'unreviewed',
            metadata: {},
          });
        }
      }

      // 3. Explicit Requirements (REQ-101, Requirement 4.2, etc.) -> SOURCE_EXPLICIT
      const reqMatches = text.match(/\bREQ-\d+(?:\.\d+)*\b/gi);
      if (reqMatches && docEntity) {
        for (const reqCode of Array.from(new Set(reqMatches))) {
          const reqEnt = await ensureEntity({
            canonicalName: reqCode.toUpperCase(),
            entityType: 'requirement',
            confidence: 1.0,
            classification: 'SOURCE_EXPLICIT',
          });
          if (reqEnt) {
            pendingEdges.push({
              tenantId: input.tenantId,
              sourceEntityId: reqEnt.entityId,
              targetEntityId: docEntity.entityId,
              relationType: 'specified_in',
              artifactId: input.artifactId,
              artifactVersionId: input.artifactVersionId,
              extractionId: input.extractionId,
              chunkId: chunk.chunkId,
              blockId: primaryBlockId,
              sourceQuote: text.slice(0, 220),
              confidence: 1.0,
              classification: 'SOURCE_EXPLICIT',
              reviewStatus: 'unreviewed',
              metadata: {sectionHeading: chunk.sectionHeading},
            });
          }
        }
      }

      // 4. Capitalized Organization / Brand mentions linked to Document -> SYSTEM_DERIVED
      const companyRegex = /\b([A-Z][A-Za-z0-9]{2,}(?:\s+[A-Z][A-Za-z0-9]+){0,2}\s+(?:Corp|Inc|LLC|Ltd|Systems|Labs|Technologies))\b/g;
      let coMatch: RegExpExecArray | null;
      while ((coMatch = companyRegex.exec(text)) !== null) {
        const orgName = coMatch[1].trim();
        const orgEnt = await ensureEntity({
          canonicalName: orgName,
          entityType: 'organization',
          confidence: 0.8,
          classification: 'SYSTEM_DERIVED',
        });
        if (orgEnt && docEntity) {
          pendingEdges.push({
            tenantId: input.tenantId,
            sourceEntityId: orgEnt.entityId,
            targetEntityId: docEntity.entityId,
            relationType: 'mentioned_in',
            artifactId: input.artifactId,
            artifactVersionId: input.artifactVersionId,
            extractionId: input.extractionId,
            chunkId: chunk.chunkId,
            blockId: primaryBlockId,
            sourceQuote: coMatch[0],
            confidence: 0.8,
            classification: 'SYSTEM_DERIVED',
            reviewStatus: 'unreviewed',
            metadata: {},
          });
        }
      }
    }

    const savedEdges = await this.store.replaceEdgesForExtraction(
      input.tenantId,
      input.extractionId,
      pendingEdges
    );

    return {
      entitiesCount: entityCache.size,
      edgesCount: savedEdges.length,
    };
  }

  /**
   * Records an AI-inferred relationship safely: never automatically promoted to HUMAN_CONFIRMED.
   */
  async recordModelInferredEdge(input: {
    tenantId: string;
    sourceName: string;
    sourceType: string;
    targetName: string;
    targetType: string;
    relationType: string;
    artifactId: string;
    artifactVersionId: string;
    extractionId: string;
    chunkId: string | null;
    blockId: string | null;
    sourceQuote: string;
    confidence: number;
  }): Promise<KnowledgeEdge> {
    const src = await this.store.upsertEntity({
      tenantId: input.tenantId,
      canonicalName: input.sourceName,
      normalizedName: normalizeEntityName(input.sourceName),
      entityType: input.sourceType,
      confidence: input.confidence,
      classification: 'MODEL_INFERRED',
      reviewStatus: 'pending_review',
    });
    const tgt = await this.store.upsertEntity({
      tenantId: input.tenantId,
      canonicalName: input.targetName,
      normalizedName: normalizeEntityName(input.targetName),
      entityType: input.targetType,
      confidence: input.confidence,
      classification: 'MODEL_INFERRED',
      reviewStatus: 'pending_review',
    });

    const saved = await this.store.replaceEdgesForExtraction(input.tenantId, input.extractionId, [
      {
        tenantId: input.tenantId,
        sourceEntityId: src.entityId,
        targetEntityId: tgt.entityId,
        relationType: input.relationType,
        artifactId: input.artifactId,
        artifactVersionId: input.artifactVersionId,
        extractionId: input.extractionId,
        chunkId: input.chunkId,
        blockId: input.blockId,
        sourceQuote: input.sourceQuote,
        confidence: input.confidence,
        classification: 'MODEL_INFERRED',
        reviewStatus: 'pending_review',
        metadata: {inferredByModel: true},
      },
    ]);
    return saved[0];
  }

  async searchEntities(tenantId: string, query?: string, limit = 50) {
    return this.store.searchEntities(tenantId, query, limit);
  }

  async getEntityDetails(tenantId: string, entityId: string) {
    return this.store.getEntityWithEdges(tenantId, entityId);
  }

  async reviewEdge(input: {
    tenantId: string;
    edgeId: string;
    decision: 'confirmed' | 'rejected';
    reviewerUserId: string | null;
  }) {
    return this.store.reviewEdge(input);
  }
}
