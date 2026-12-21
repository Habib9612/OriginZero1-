/**
 * OriginZero Model Intelligence — CSV Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class CsvParser implements DocumentParser {
  readonly parserName = 'csv-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    const normalized = normalizeExtractedText(raw);
    const lines = normalized.split('\n').filter((l) => l.trim().length > 0);

    const rows = lines.map((line) => {
      // Simple CSV split handling quotes basic or comma
      return line.split(',').map((cell) => cell.trim().replace(/^"(.*)"$/, '$1'));
    });

    const headers = rows.length > 0 ? rows[0] : [];
    const dataRows = rows.length > 1 ? rows.slice(1) : [];

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const tableBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: normalized,
        contentJson: {rowCount: rows.length, columnCount: headers.length},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 1.0,
        metadata: {filename: input.filename},
      },
      {
        blockId: tableBlockId,
        parentBlockId: docBlockId,
        blockType: 'table',
        contentText: normalized,
        contentJson: {headers, rows: dataRows},
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence: 1.0,
        metadata: {rowCount: rows.length},
      },
    ];

    return {blocks, documentMetadata: {headers, totalRows: rows.length}};
  }
}
