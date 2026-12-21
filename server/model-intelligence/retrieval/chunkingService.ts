/**
 * OriginZero Model Intelligence — Strategy-Aware Document Chunking Service.
 *
 * Wraps the existing IntelligentChunkingEngine with 5 explicit strategies:
 *  - `fixed_size`: bounded character windows with overlap
 *  - `recursive_structural`: delegates to IntelligentChunkingEngine (default)
 *  - `heading_aware`: keeps sections and headings cohesive with heading paths
 *  - `table_aware`: preserves table columns, row offsets, and structured cells
 *  - `page_aware`: strictly respects page boundaries when page numbers exist
 *
 * Every strategy produces deterministic SHA-256 chunkIds and preserves full lineage.
 */
import crypto from 'node:crypto';
import type {DocumentBlock} from '../extraction/types.ts';
import {
  IntelligentChunkingEngine,
  type ChunkingInput,
} from '../chunking/chunkingEngine.ts';
import type {
  ChunkingStrategy,
  ChunkType,
  IntelligenceChunk,
  StrategyChunkingOptions,
} from './types.ts';

const DEFAULT_MAX_CHUNK_CHARS = 1000;
const DEFAULT_OVERLAP_CHARS = 150;
const DEFAULT_MAX_TABLE_ROWS = 25;

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function uniqueSortedPages(blocks: DocumentBlock[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const b of blocks) {
    if (typeof b.pageNumber === 'number' && Number.isFinite(b.pageNumber) && b.pageNumber > 0 && !seen.has(b.pageNumber)) {
      seen.add(b.pageNumber);
      out.push(Math.trunc(b.pageNumber));
    }
  }
  return out.sort((a, b) => a - b);
}

function mapBlockTypeToChunkType(blockType: string): ChunkType {
  switch (blockType) {
    case 'heading':
    case 'section':
      return 'section';
    case 'table':
      return 'table';
    case 'code':
      return 'code';
    case 'list':
    case 'list_item':
      return 'list';
    default:
      return 'paragraph';
  }
}

export function selectStrategyForDocumentType(
  fileCategory?: string,
  fileExtension?: string
): ChunkingStrategy {
  const ext = (fileExtension || '').toLowerCase().replace(/^\./, '');
  const cat = (fileCategory || '').toLowerCase();

  if (ext === 'csv' || ext === 'xlsx' || ext === 'xls' || ext === 'tsv' || cat === 'spreadsheet') {
    return 'table_aware';
  }
  if (ext === 'pdf' || ext === 'pptx' || ext === 'ppt') {
    return 'page_aware';
  }
  if (ext === 'md' || ext === 'markdown' || ext === 'docx' || ext === 'html' || ext === 'htm') {
    return 'heading_aware';
  }
  if (ext === 'txt' || ext === 'log') {
    return 'fixed_size';
  }
  return 'recursive_structural';
}

export class ChunkingService {
  private readonly engine: IntelligentChunkingEngine;

  constructor(engine?: IntelligentChunkingEngine) {
    this.engine = engine ?? new IntelligentChunkingEngine();
  }

  chunkDocument(
    input: ChunkingInput,
    strategyOpts?: StrategyChunkingOptions
  ): {strategy: ChunkingStrategy; chunks: IntelligenceChunk[]} {
    const strategy =
      strategyOpts?.strategy ??
      selectStrategyForDocumentType(strategyOpts?.fileCategory, strategyOpts?.fileExtension);

    const maxChunkChars = Math.max(
      120,
      Math.min(8000, strategyOpts?.maxChunkChars ?? input.options?.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS)
    );
    const overlapChars = Math.max(
      0,
      Math.min(
        Math.floor(maxChunkChars / 2),
        strategyOpts?.overlapChars ?? input.options?.overlapChars ?? DEFAULT_OVERLAP_CHARS
      )
    );
    const maxTableRows = Math.max(
      1,
      Math.min(
        200,
        strategyOpts?.maxTableRowsPerChunk ?? input.options?.maxTableRowsPerChunk ?? DEFAULT_MAX_TABLE_ROWS
      )
    );

    if (strategy === 'fixed_size') {
      return {
        strategy,
        chunks: this.chunkFixedSize(input, maxChunkChars, overlapChars),
      };
    }

    if (strategy === 'page_aware') {
      return {
        strategy,
        chunks: this.chunkPageAware(input, maxChunkChars, overlapChars, maxTableRows),
      };
    }

    if (strategy === 'heading_aware') {
      return {
        strategy,
        chunks: this.chunkHeadingAware(input, maxChunkChars, overlapChars, maxTableRows),
      };
    }

    if (strategy === 'table_aware') {
      return {
        strategy,
        chunks: this.chunkTableAware(input, maxChunkChars, overlapChars, maxTableRows),
      };
    }

    // recursive_structural (reuses IntelligentChunkingEngine directly)
    const chunks = this.engine.chunkDocument({
      ...input,
      options: {
        maxChunkChars,
        overlapChars,
        maxTableRowsPerChunk: maxTableRows,
      },
    });
    return {
      strategy: 'recursive_structural',
      chunks: chunks.map((ch) => ({
        ...ch,
        metadata: {
          ...ch.metadata,
          chunkingStrategy: 'recursive_structural',
        },
      })),
    };
  }

  private buildDeterministicChunk(params: {
    input: ChunkingInput;
    strategy: ChunkingStrategy;
    chunkIndex: number;
    chunkType: ChunkType;
    parentChunkId: string | null;
    sectionHeading: string | null;
    headingPath: string[];
    contentText: string;
    contentJson: Record<string, unknown>;
    sourceBlockIds: string[];
    pageNumbers: number[];
    sourceConfidence: number;
    metadata?: Record<string, unknown>;
    now: string;
  }): IntelligenceChunk {
    const normalizedText = params.contentText.trim();
    const contentHash = sha256Hex(
      JSON.stringify({
        strategy: params.strategy,
        chunkType: params.chunkType,
        sectionHeading: params.sectionHeading,
        headingPath: params.headingPath,
        contentText: normalizedText,
        contentJson: params.contentJson,
        pageNumbers: params.pageNumbers,
      })
    );
    const chunkId = `chk_${sha256Hex(
      `${params.input.tenantId}|${params.input.extractionId}|${params.strategy}|${params.chunkIndex}|${contentHash}`
    ).slice(0, 20)}`;

    return {
      chunkId,
      tenantId: params.input.tenantId,
      projectId: params.input.projectId ?? null,
      artifactId: params.input.artifactId,
      artifactVersionId: params.input.artifactVersionId,
      extractionId: params.input.extractionId,
      documentVersion: params.input.documentVersion,
      parentChunkId: params.parentChunkId,
      chunkType: params.chunkType,
      chunkIndex: params.chunkIndex,
      sectionHeading: params.sectionHeading,
      headingPath: [...params.headingPath],
      contentText: normalizedText,
      contentJson: params.contentJson,
      sourceBlockIds: Array.from(new Set(params.sourceBlockIds)),
      pageNumbers: [...params.pageNumbers],
      crossReferences: [],
      metadata: {
        ...(params.metadata ?? {}),
        chunkingStrategy: params.strategy,
        charCount: normalizedText.length,
      },
      contentHash,
      sourceConfidence: params.sourceConfidence,
      isActive: true,
      artifactCreatedAt: params.input.artifactCreatedAt,
      createdAt: params.now,
    };
  }

  private chunkFixedSize(
    input: ChunkingInput,
    maxChunkChars: number,
    overlapChars: number
  ): IntelligenceChunk[] {
    const sorted = [...input.blocks]
      .filter((b) => b.blockType !== 'document' && b.blockType !== 'page' && b.contentText.trim())
      .sort((a, b) => (a.sourcePosition ?? 0) - (b.sourcePosition ?? 0));

    if (sorted.length === 0) return [];

    // Build flat text with block character spans for exact lineage mapping
    const segments: Array<{block: DocumentBlock; start: number; end: number}> = [];
    let fullText = '';
    for (const block of sorted) {
      const text = block.contentText.trim();
      const start = fullText.length;
      if (fullText.length > 0) fullText += '\n\n';
      const actualStart = fullText.length;
      fullText += text;
      segments.push({block, start: actualStart, end: fullText.length});
      void start;
    }

    const safeOverlap = Math.min(overlapChars, Math.floor(maxChunkChars / 2));
    const chunks: IntelligenceChunk[] = [];
    const now = new Date().toISOString();
    let cursor = 0;

    while (cursor < fullText.length) {
      const end = Math.min(fullText.length, cursor + maxChunkChars);
      const slice = fullText.slice(cursor, end).trim();
      if (slice) {
        const overlapping = segments.filter((s) => s.end > cursor && s.start < end);
        const minConf = overlapping.reduce(
          (m, s) => Math.min(m, typeof s.block.confidence === 'number' ? s.block.confidence : 1),
          1
        );
        const primaryType =
          overlapping.length === 1 ? mapBlockTypeToChunkType(overlapping[0].block.blockType) : 'paragraph';

        chunks.push(
          this.buildDeterministicChunk({
            input,
            strategy: 'fixed_size',
            chunkIndex: chunks.length,
            chunkType: primaryType,
            parentChunkId: null,
            sectionHeading: null,
            headingPath: [],
            contentText: slice,
            contentJson: {startOffset: cursor, endOffset: end, overlapChars: safeOverlap},
            sourceBlockIds: overlapping.map((s) => s.block.blockId),
            pageNumbers: uniqueSortedPages(overlapping.map((s) => s.block)),
            sourceConfidence: minConf,
            metadata: {startOffset: cursor, endOffset: end},
            now,
          })
        );
      }
      if (end >= fullText.length) break;
      cursor = Math.max(cursor + 1, end - safeOverlap);
    }

    return chunks;
  }

  private chunkHeadingAware(
    input: ChunkingInput,
    maxChunkChars: number,
    overlapChars: number,
    maxTableRows: number
  ): IntelligenceChunk[] {
    // IntelligentChunkingEngine already tracks heading stacks and prefixes heading paths.
    // Re-tag metadata cleanly and ensure parentChunkId references the enclosing section chunk.
    const base = this.engine.chunkDocument({
      ...input,
      options: {maxChunkChars, overlapChars, maxTableRowsPerChunk: maxTableRows},
    });
    return base.map((ch) => ({
      ...ch,
      metadata: {
        ...ch.metadata,
        chunkingStrategy: 'heading_aware',
        hasHeadingContext: Boolean(ch.sectionHeading || ch.headingPath.length > 0),
      },
    }));
  }

  private chunkTableAware(
    input: ChunkingInput,
    maxChunkChars: number,
    overlapChars: number,
    maxTableRows: number
  ): IntelligenceChunk[] {
    // Preserve full headers and row offsets with smaller row batches when needed for precision
    const base = this.engine.chunkDocument({
      ...input,
      options: {
        maxChunkChars,
        overlapChars,
        maxTableRowsPerChunk: Math.min(maxTableRows, 20),
      },
    });
    return base.map((ch) => ({
      ...ch,
      metadata: {
        ...ch.metadata,
        chunkingStrategy: 'table_aware',
        isTableChunk: ch.chunkType === 'table',
      },
    }));
  }

  private chunkPageAware(
    input: ChunkingInput,
    maxChunkChars: number,
    overlapChars: number,
    maxTableRows: number
  ): IntelligenceChunk[] {
    const sorted = [...input.blocks]
      .filter((b) => b.blockType !== 'document' && b.blockType !== 'page')
      .sort((a, b) => (a.sourcePosition ?? 0) - (b.sourcePosition ?? 0));

    const hasPages = sorted.some((b) => typeof b.pageNumber === 'number' && b.pageNumber > 0);
    if (!hasPages) {
      // Never invent page numbers — gracefully delegate to structural chunking
      const fallback = this.engine.chunkDocument({
        ...input,
        options: {maxChunkChars, overlapChars, maxTableRowsPerChunk: maxTableRows},
      });
      return fallback.map((ch) => ({
        ...ch,
        metadata: {
          ...ch.metadata,
          chunkingStrategy: 'page_aware',
          pageBoundaryApplied: false,
        },
      }));
    }

    // Group strictly by pageNumber preserving original source order
    const groups: Array<{pageKey: number | null; blocks: DocumentBlock[]}> = [];
    for (const block of sorted) {
      const p = typeof block.pageNumber === 'number' && block.pageNumber > 0 ? Math.trunc(block.pageNumber) : null;
      const last = groups[groups.length - 1];
      if (!last || last.pageKey !== p) {
        groups.push({pageKey: p, blocks: [block]});
      } else {
        last.blocks.push(block);
      }
    }

    const out: IntelligenceChunk[] = [];
    const now = new Date().toISOString();

    for (const group of groups) {
      const pageChunks = this.engine.chunkDocument({
        ...input,
        blocks: group.blocks,
        options: {maxChunkChars, overlapChars, maxTableRowsPerChunk: maxTableRows},
      });
      for (const ch of pageChunks) {
        const chunkIndex = out.length;
        const pageNumbers = group.pageKey !== null ? [group.pageKey] : [];
        const chunkId = `chk_${sha256Hex(
          `${input.tenantId}|${input.extractionId}|page_aware|${chunkIndex}|${ch.contentHash}`
        ).slice(0, 20)}`;
        out.push({
          ...ch,
          chunkId,
          chunkIndex,
          pageNumbers,
          metadata: {
            ...ch.metadata,
            chunkingStrategy: 'page_aware',
            pageBoundaryApplied: group.pageKey !== null,
          },
          createdAt: now,
        });
      }
    }

    return out;
  }

  /**
   * Converts redacted blocks into safe in-memory chunks WITHOUT persisting raw
   * or redacted duplicates into the immutable Raw Vault or overwriting `mi_chunks`.
   */
  chunkRedactedBlocks(input: {
    tenantId: string;
    projectId: string | null;
    spaceId: string;
    artifactId: string;
    artifactVersionId: string;
    extractionId: string;
    documentVersion: number;
    artifactCreatedAt: string;
    blocks: Array<{
      blockId: string;
      blockType: string;
      parentBlockId: string | null;
      contentText: string;
      contentJson: Record<string, unknown>;
      pageNumber: number | null;
      confidence: number;
    }>;
  }): IntelligenceChunk[] {
    const docBlocks: DocumentBlock[] = input.blocks.map((b, idx) => ({
      blockId: b.blockId,
      extractionId: input.extractionId,
      parentBlockId: b.parentBlockId,
      blockType: b.blockType as DocumentBlock['blockType'],
      contentText: b.contentText,
      contentJson: b.contentJson ?? {},
      pageNumber: b.pageNumber ?? null,
      sourcePosition: idx,
      boundingBox: null,
      confidence: b.confidence ?? 1.0,
      metadata: {redacted: true, spaceId: input.spaceId},
      createdAt: input.artifactCreatedAt,
    }));

    const baseChunks = this.engine.chunkDocument({
      tenantId: input.tenantId,
      projectId: input.projectId,
      artifactId: input.artifactId,
      artifactVersionId: input.artifactVersionId,
      extractionId: input.extractionId,
      documentVersion: input.documentVersion,
      artifactCreatedAt: input.artifactCreatedAt,
      blocks: docBlocks,
    });

    return baseChunks.map((ch) => ({
      ...ch,
      chunkId: `chk_red_${sha256Hex(`${input.spaceId}|${ch.chunkId}`).slice(0, 16)}`,
      metadata: {
        ...ch.metadata,
        redacted: true,
        spaceId: input.spaceId,
      },
    }));
  }
}
