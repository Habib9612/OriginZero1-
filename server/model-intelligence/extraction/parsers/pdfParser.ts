/**
 * OriginZero Model Intelligence — PDF Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class PdfParser implements DocumentParser {
  readonly parserName = 'pdf-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const rawBuf = fs.readFileSync(input.filePath);
    const textPreview = rawBuf.toString('latin1');

    // Extract text streams between BT and ET operators or literal strings in parentheses
    const stringMatches = textPreview.match(/\((?:\\.|[^()\\])*\)\s*Tj/g);
    let extractedLines: string[] = [];
    if (stringMatches) {
      extractedLines = stringMatches.map((s) => {
        const inner = s.replace(/^\(/, '').replace(/\)\s*Tj$/, '');
        return inner.replace(/\\([()\\])/g, '$1');
      });
    }

    if (extractedLines.length === 0) {
      // Fallback extraction of readable ASCII runs
      const runs = textPreview.match(/[A-Za-z0-9\s.,;:!?()-]{4,}/g);
      if (runs) {
        extractedLines = runs.map((r) => r.trim()).filter((r) => r.length > 3);
      }
    }

    const fullText = normalizeExtractedText(extractedLines.join('\n'));
    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    // Estimate page count by counting /Page or /Type /Page occurrences
    const pageCountMatch = textPreview.match(/\/Type\s*\/Page\b/g);
    const pageCount = pageCountMatch ? Math.max(1, pageCountMatch.length) : 1;

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: fullText,
        contentJson: {pageCount},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 0.9,
        metadata: {filename: input.filename, pageCount},
      },
    ];

    let pos = 1;
    for (let i = 0; i < extractedLines.length; i++) {
      const line = extractedLines[i].trim();
      if (!line) continue;
      const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const pageNum = Math.min(pageCount, Math.floor(i / Math.max(1, Math.ceil(extractedLines.length / pageCount))) + 1);
      blocks.push({
        blockId,
        parentBlockId: docBlockId,
        blockType: i === 0 ? 'heading' : 'paragraph',
        contentText: line,
        contentJson: {},
        pageNumber: pageNum,
        sourcePosition: pos++,
        boundingBox: null,
        confidence: 0.9,
        metadata: {lineIndex: i},
      });
    }

    return {blocks, documentMetadata: {pageCount, lineCount: extractedLines.length}};
  }
}
