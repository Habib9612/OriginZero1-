/**
 * OriginZero Model Intelligence — TXT Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class TextParser implements DocumentParser {
  readonly parserName = 'text-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    const normalized = normalizeExtractedText(raw);
    const lines = normalized.split(/\n\s*\n/);

    const blocks: Array<any> = [];
    let pos = 0;

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    blocks.push({
      blockId: docBlockId,
      parentBlockId: null,
      blockType: 'document',
      contentText: normalized,
      contentJson: {lineCount: lines.length},
      pageNumber: 1,
      sourcePosition: pos++,
      boundingBox: null,
      confidence: 1.0,
      metadata: {filename: input.filename},
    });

    for (let i = 0; i < lines.length; i++) {
      const text = lines[i].trim();
      if (!text) continue;
      const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      blocks.push({
        blockId,
        parentBlockId: docBlockId,
        blockType: 'paragraph',
        contentText: text,
        contentJson: {},
        pageNumber: 1,
        sourcePosition: pos++,
        boundingBox: null,
        confidence: 1.0,
        metadata: {paragraphIndex: i},
      });
    }

    return {blocks, documentMetadata: {totalLines: lines.length}};
  }
}
