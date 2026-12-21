/**
 * OriginZero Model Intelligence — PPTX Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import {inspectOoxmlZipSafely} from '../../vault/fileValidation.ts';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class PptxParser implements DocumentParser {
  readonly parserName = 'pptx-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    inspectOoxmlZipSafely(input.filePath, 'pptx');

    const fd = fs.openSync(input.filePath, 'r');
    const st = fs.fstatSync(fd);
    const buf = Buffer.alloc(st.size);
    fs.readSync(fd, buf, 0, st.size, 0);
    fs.closeSync(fd);

    const textPreview = buf.toString('latin1');
    const tMatches = textPreview.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g);
    const textPieces = tMatches ? tMatches.map((t) => t.replace(/<[^>]+>/g, '').trim()).filter(Boolean) : [];

    const fullText = normalizeExtractedText(textPieces.join('\n\n'));
    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: fullText,
        contentJson: {textPieceCount: textPieces.length},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 0.95,
        metadata: {filename: input.filename},
      },
    ];

    let pos = 1;
    for (const piece of textPieces) {
      const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      blocks.push({
        blockId,
        parentBlockId: docBlockId,
        blockType: 'paragraph',
        contentText: piece,
        contentJson: {},
        pageNumber: 1,
        sourcePosition: pos++,
        boundingBox: null,
        confidence: 0.95,
        metadata: {},
      });
    }

    return {blocks, documentMetadata: {textPieceCount: textPieces.length}};
  }
}
