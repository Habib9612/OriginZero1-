/**
 * OriginZero Model Intelligence — XML Document Parser (using fast-xml-parser).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import {XMLParser} from 'fast-xml-parser';
import type {DocumentParser, ParserInput} from '../types.ts';

export class XmlParser implements DocumentParser {
  readonly parserName = 'xml-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
    });

    let parsed: any;
    try {
      parsed = parser.parse(raw);
    } catch (err) {
      throw new Error(`Invalid XML document: ${err instanceof Error ? err.message : 'parse error'}`);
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
        contentJson: parsed,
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
        contentJson: parsed,
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence: 1.0,
        metadata: {language: 'xml'},
      },
    ];

    return {blocks, documentMetadata: {rootKeys: Object.keys(parsed || {})}};
  }
}
