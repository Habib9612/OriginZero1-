/**
 * OriginZero Model Intelligence — Intelligent Document Chunking Engine.
 *
 * Transforms Phase 2 DocumentBlocks into context-preserving, deterministic,
 * idempotent retrieval units that retain:
 *  - Heading & section hierarchy context
 *  - Structured table columns, row relationships & cell provenance
 *  - Intact code blocks & cohesive lists
 *  - Page numbers (only when actually present in blocks)
 *  - Parent-child chunk links & cross-references
 */
import crypto from 'node:crypto';
import type {DocumentBlock} from '../extraction/types.ts';
import type {ChunkType, IntelligenceChunk} from '../types/retrievalTypes.ts';

export interface ChunkingOptions {
  maxChunkChars?: number;
  overlapChars?: number;
  maxTableRowsPerChunk?: number;
}

export interface ChunkingInput {
  tenantId: string;
  projectId: string | null;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string;
  documentVersion: number;
  artifactCreatedAt: string;
  blocks: DocumentBlock[];
  options?: ChunkingOptions;
}

const DEFAULT_MAX_CHUNK_CHARS = 1000;
const DEFAULT_OVERLAP_CHARS = 150;
const DEFAULT_MAX_TABLE_ROWS = 25;

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function uniqueOrderedNumbers(nums: Array<number | null | undefined>): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const n of nums) {
    if (typeof n === 'number' && Number.isFinite(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(Math.trunc(n));
    }
  }
  return out.sort((a, b) => a - b);
}

function extractCrossReferences(text: string): string[] {
  if (!text) return [];
  const refs = new Set<string>();
  const patterns = [
    /\b(?:Section|Sec\.|Chapter|Table|Figure|Fig\.|Appendix)\s+[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*/gi,
    /https?:\/\/[^\s)>"']+/gi,
    /\b[A-Za-z0-9_-]+\.(?:pdf|docx|xlsx|pptx|csv|json|xml|md|txt|html)\b/gi,
  ];
  for (const regex of patterns) {
    const matches = text.match(regex);
    if (matches) {
      for (const m of matches) {
        refs.add(m.trim());
        if (refs.size >= 25) break;
      }
    }
  }
  return Array.from(refs);
}

function splitTextWithOverlap(text: string, maxChars: number, overlapChars: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const parts: string[] = [];
  let start = 0;
  const safeOverlap = Math.min(Math.max(0, overlapChars), Math.floor(maxChars / 2));

  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const lastBreak = Math.max(
        slice.lastIndexOf('\n\n'),
        slice.lastIndexOf('. '),
        slice.lastIndexOf('\n'),
        slice.lastIndexOf(' ')
      );
      if (lastBreak > Math.floor(maxChars * 0.45)) {
        end = start + lastBreak + 1;
      }
    }
    const piece = clean.slice(start, end).trim();
    if (piece) {
      parts.push(piece);
    }
    if (end >= clean.length) break;
    const nextStart = Math.max(start + 1, end - safeOverlap);
    start = nextStart;
  }

  return parts;
}

function formatHeadingPrefix(headingPath: string[]): string {
  if (headingPath.length === 0) return '';
  return `[Section: ${headingPath.join(' > ')}]\n`;
}

function formatTableRowText(headers: string[], rows: Array<Array<unknown>>, startRowIndex: number): string {
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(`Table Columns: ${headers.join(' | ')}`);
  }
  for (let i = 0; i < rows.length; i++) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const pairs = row.map((cell, colIdx) => {
      const colName = headers[colIdx] || `Column_${colIdx + 1}`;
      const val = cell === null || cell === undefined ? '' : String(cell);
      return `${colName}=${val}`;
    });
    lines.push(`Row ${startRowIndex + i + 1}: ${pairs.join(' | ')}`);
  }
  return lines.join('\n');
}

export class IntelligentChunkingEngine {
  chunkDocument(input: ChunkingInput): IntelligenceChunk[] {
    const maxChunkChars = Math.max(120, Math.min(8000, input.options?.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS));
    const overlapChars = Math.max(0, Math.min(Math.floor(maxChunkChars / 2), input.options?.overlapChars ?? DEFAULT_OVERLAP_CHARS));
    const maxTableRows = Math.max(1, Math.min(200, input.options?.maxTableRowsPerChunk ?? DEFAULT_MAX_TABLE_ROWS));

    const sortedBlocks = [...input.blocks].sort((a, b) => {
      const posA = a.sourcePosition ?? 0;
      const posB = b.sourcePosition ?? 0;
      return posA - posB;
    });

    const nonDocumentBlocks = sortedBlocks.filter((b) => b.blockType !== 'document' && b.blockType !== 'page');
    const blocksToProcess = nonDocumentBlocks.length > 0 ? nonDocumentBlocks : sortedBlocks;
    const now = new Date().toISOString();

    const chunks: IntelligenceChunk[] = [];
    const headingStack: Array<{level: number; text: string; sectionChunkId: string}> = [];

    const makeChunk = (params: {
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
    }): IntelligenceChunk => {
      const chunkIndex = chunks.length;
      const normalizedContent = params.contentText.trim();
      const crossReferences = extractCrossReferences(normalizedContent);

      const hashPayload = JSON.stringify({
        chunkType: params.chunkType,
        sectionHeading: params.sectionHeading,
        headingPath: params.headingPath,
        contentText: normalizedContent,
        contentJson: params.contentJson,
        pageNumbers: params.pageNumbers,
      });
      const contentHash = sha256Hex(hashPayload);
      const chunkId = `chk_${sha256Hex(
        `${input.tenantId}|${input.extractionId}|${chunkIndex}|${contentHash}`
      ).slice(0, 20)}`;

      const chunk: IntelligenceChunk = {
        chunkId,
        tenantId: input.tenantId,
        projectId: input.projectId ?? null,
        artifactId: input.artifactId,
        artifactVersionId: input.artifactVersionId,
        extractionId: input.extractionId,
        documentVersion: input.documentVersion,
        parentChunkId: params.parentChunkId,
        chunkType: params.chunkType,
        chunkIndex,
        sectionHeading: params.sectionHeading,
        headingPath: [...params.headingPath],
        contentText: normalizedContent,
        contentJson: params.contentJson,
        sourceBlockIds: [...params.sourceBlockIds],
        pageNumbers: [...params.pageNumbers],
        crossReferences,
        metadata: {
          ...(params.metadata ?? {}),
          charCount: normalizedContent.length,
        },
        contentHash,
        sourceConfidence: params.sourceConfidence,
        isActive: true,
        artifactCreatedAt: input.artifactCreatedAt,
        createdAt: now,
      };

      chunks.push(chunk);
      return chunk;
    };

    const currentHeadingPath = () => headingStack.map((h) => h.text);
    const currentSectionHeading = () =>
      headingStack.length > 0 ? headingStack[headingStack.length - 1].text : null;
    const currentParentChunkId = () =>
      headingStack.length > 0 ? headingStack[headingStack.length - 1].sectionChunkId : null;

    let pendingBuffer: DocumentBlock[] = [];
    let pendingMode: 'paragraph' | 'list' | null = null;

    const flushPending = () => {
      if (pendingBuffer.length === 0 || !pendingMode) return;

      const headingPath = currentHeadingPath();
      const sectionHeading = currentSectionHeading();
      const parentChunkId = currentParentChunkId();
      const prefix = formatHeadingPrefix(headingPath);

      const combinedLines = pendingBuffer.map((b) =>
        pendingMode === 'list' ? `- ${b.contentText.trim()}` : b.contentText.trim()
      );
      const joined = combinedLines.join(pendingMode === 'list' ? '\n' : '\n\n');
      const sourceBlockIds = pendingBuffer.map((b) => b.blockId);
      const pageNumbers = uniqueOrderedNumbers(pendingBuffer.map((b) => b.pageNumber));
      const minConfidence = pendingBuffer.reduce(
        (acc, b) => Math.min(acc, typeof b.confidence === 'number' ? b.confidence : 1),
        1.0
      );

      const bodyBudget = Math.max(80, maxChunkChars - prefix.length);
      const segments = splitTextWithOverlap(joined, bodyBudget, overlapChars);

      for (let i = 0; i < segments.length; i++) {
        makeChunk({
          chunkType: pendingMode,
          parentChunkId,
          sectionHeading,
          headingPath,
          contentText: `${prefix}${segments[i]}`,
          contentJson:
            pendingMode === 'list'
              ? {items: combinedLines, partIndex: i, totalParts: segments.length}
              : {partIndex: i, totalParts: segments.length},
          sourceBlockIds,
          pageNumbers,
          sourceConfidence: minConfidence,
        });
      }

      pendingBuffer = [];
      pendingMode = null;
    };

    for (const block of blocksToProcess) {
      if (block.blockType === 'heading' || block.blockType === 'section') {
        flushPending();

        const rawLevel =
          typeof block.contentJson?.level === 'number'
            ? block.contentJson.level
            : typeof block.metadata?.level === 'number'
              ? (block.metadata.level as number)
              : 1;
        const level = Math.max(1, Math.min(6, Math.trunc(rawLevel)));
        const headingText = block.contentText.trim();
        if (!headingText) continue;

        while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
          headingStack.pop();
        }

        const parentSectionId = currentParentChunkId();
        const nextPath = [...currentHeadingPath(), headingText];

        const sectionChunk = makeChunk({
          chunkType: 'section',
          parentChunkId: parentSectionId,
          sectionHeading: headingText,
          headingPath: nextPath,
          contentText: `${formatHeadingPrefix(nextPath)}${headingText}`,
          contentJson: {level, heading: headingText},
          sourceBlockIds: [block.blockId],
          pageNumbers: uniqueOrderedNumbers([block.pageNumber]),
          sourceConfidence: block.confidence ?? 1.0,
          metadata: {headingLevel: level},
        });

        headingStack.push({level, text: headingText, sectionChunkId: sectionChunk.chunkId});
        continue;
      }

      if (block.blockType === 'table') {
        flushPending();
        const headingPath = currentHeadingPath();
        const sectionHeading = currentSectionHeading();
        const parentChunkId = currentParentChunkId();
        const prefix = formatHeadingPrefix(headingPath);

        const headers = Array.isArray(block.contentJson?.headers)
          ? (block.contentJson.headers as unknown[]).map((h) => String(h ?? '').trim())
          : [];
        const rawRows = Array.isArray(block.contentJson?.rows)
          ? (block.contentJson.rows as Array<Array<unknown>>)
          : [];
        const pageNumbers = uniqueOrderedNumbers([block.pageNumber]);

        if (rawRows.length <= maxTableRows) {
          const tableText =
            rawRows.length > 0 || headers.length > 0
              ? formatTableRowText(headers, rawRows, 0)
              : block.contentText.trim();
          makeChunk({
            chunkType: 'table',
            parentChunkId,
            sectionHeading,
            headingPath,
            contentText: `${prefix}${tableText}`,
            contentJson: {
              headers,
              rows: rawRows,
              rowOffset: 0,
              columnCount: headers.length,
              totalRows: rawRows.length,
            },
            sourceBlockIds: [block.blockId],
            pageNumbers,
            sourceConfidence: block.confidence ?? 1.0,
          });
        } else {
          // Large table: emit root summary chunk + row-batched child chunks preserving headers
          const rootSummary = makeChunk({
            chunkType: 'table',
            parentChunkId,
            sectionHeading,
            headingPath,
            contentText: `${prefix}Table Summary (${rawRows.length} rows). Columns: ${headers.join(' | ')}`,
            contentJson: {
              headers,
              rows: rawRows.slice(0, 3),
              isSummary: true,
              rowOffset: 0,
              columnCount: headers.length,
              totalRows: rawRows.length,
            },
            sourceBlockIds: [block.blockId],
            pageNumbers,
            sourceConfidence: block.confidence ?? 1.0,
          });

          for (let offset = 0; offset < rawRows.length; offset += maxTableRows) {
            const batch = rawRows.slice(offset, offset + maxTableRows);
            const batchText = formatTableRowText(headers, batch, offset);
            makeChunk({
              chunkType: 'table',
              parentChunkId: rootSummary.chunkId,
              sectionHeading,
              headingPath,
              contentText: `${prefix}${batchText}`,
              contentJson: {
                headers,
                rows: batch,
                rowOffset: offset,
                columnCount: headers.length,
                totalRows: rawRows.length,
              },
              sourceBlockIds: [block.blockId],
              pageNumbers,
              sourceConfidence: block.confidence ?? 1.0,
            });
          }
        }
        continue;
      }

      if (block.blockType === 'code') {
        flushPending();
        const headingPath = currentHeadingPath();
        const sectionHeading = currentSectionHeading();
        const parentChunkId = currentParentChunkId();
        const prefix = formatHeadingPrefix(headingPath);
        const codeText = block.contentText;
        if (!codeText.trim()) continue;

        const maxCodeChars = maxChunkChars * 2;
        const pageNumbers = uniqueOrderedNumbers([block.pageNumber]);

        if (codeText.length <= maxCodeChars) {
          makeChunk({
            chunkType: 'code',
            parentChunkId,
            sectionHeading,
            headingPath,
            contentText: `${prefix}${codeText}`,
            contentJson: block.contentJson ?? {},
            sourceBlockIds: [block.blockId],
            pageNumbers,
            sourceConfidence: block.confidence ?? 1.0,
          });
        } else {
          // Split large code block along line boundaries only, never mid-line
          const lines = codeText.split('\n');
          let lineBuf: string[] = [];
          let lineLen = 0;
          let part = 0;
          for (const line of lines) {
            if (lineBuf.length > 0 && lineLen + line.length + 1 > maxCodeChars) {
              makeChunk({
                chunkType: 'code',
                parentChunkId,
                sectionHeading,
                headingPath,
                contentText: `${prefix}${lineBuf.join('\n')}`,
                contentJson: {...(block.contentJson ?? {}), partIndex: part++},
                sourceBlockIds: [block.blockId],
                pageNumbers,
                sourceConfidence: block.confidence ?? 1.0,
              });
              lineBuf = [];
              lineLen = 0;
            }
            lineBuf.push(line);
            lineLen += line.length + 1;
          }
          if (lineBuf.length > 0) {
            makeChunk({
              chunkType: 'code',
              parentChunkId,
              sectionHeading,
              headingPath,
              contentText: `${prefix}${lineBuf.join('\n')}`,
              contentJson: {...(block.contentJson ?? {}), partIndex: part},
              sourceBlockIds: [block.blockId],
              pageNumbers,
              sourceConfidence: block.confidence ?? 1.0,
            });
          }
        }
        continue;
      }

      if (block.blockType === 'list_item' || block.blockType === 'list') {
        const text = block.contentText.trim();
        if (!text) continue;
        if (pendingMode !== 'list') {
          flushPending();
          pendingMode = 'list';
        }
        const currentLen = pendingBuffer.reduce((s, b) => s + b.contentText.length + 3, 0);
        if (pendingBuffer.length > 0 && currentLen + text.length > maxChunkChars - 120) {
          flushPending();
          pendingMode = 'list';
        }
        pendingBuffer.push(block);
        continue;
      }

      // Paragraph, caption, image description, document fallback, etc.
      const text = block.contentText.trim();
      if (!text && Object.keys(block.contentJson ?? {}).length === 0) continue;

      const effectiveText =
        text ||
        `[${block.blockType}] ${JSON.stringify(block.contentJson ?? {})}`;

      if (pendingMode !== 'paragraph') {
        flushPending();
        pendingMode = 'paragraph';
      }

      const currentLen = pendingBuffer.reduce((s, b) => s + b.contentText.length + 2, 0);
      const lastPage = pendingBuffer.length > 0 ? pendingBuffer[pendingBuffer.length - 1].pageNumber : null;
      const pageChanged =
        pendingBuffer.length > 0 &&
        block.pageNumber !== null &&
        lastPage !== null &&
        block.pageNumber !== lastPage;

      if (pendingBuffer.length > 0 && (pageChanged || currentLen + effectiveText.length > maxChunkChars - 120)) {
        flushPending();
        pendingMode = 'paragraph';
      }
      pendingBuffer.push({...block, contentText: effectiveText});
    }

    flushPending();
    return chunks;
  }
}
