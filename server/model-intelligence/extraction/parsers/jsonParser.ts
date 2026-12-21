/**
 * OriginZero Model Intelligence — JSON Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';

export class JsonParser implements DocumentParser {
  readonly parserName = 'json-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON document: ${err instanceof Error ? err.message : 'parse error'}`);
    }

    const pretty = JSON.stringify(parsed, null, 2);
    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const codeBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: pretty,
        contentJson: typeof parsed === 'object' && parsed !== null ? parsed : {value: parsed},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 1.0,
        metadata: {filename: input.filename},
      },
      {
        blockId: codeBlockId,
        parentBlockId: docBlockId,
        blockType: 'code',
        contentText: pretty,
        contentJson: typeof parsed === 'object' && parsed !== null ? parsed : {value: parsed},
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence: 1.0,
        metadata: {language: 'json'},
      },
    ];

    return {blocks, documentMetadata: {type: typeof parsed}};
  }
}
