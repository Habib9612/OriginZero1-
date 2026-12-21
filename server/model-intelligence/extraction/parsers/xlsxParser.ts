/**
 * OriginZero Model Intelligence — XLSX Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import {inspectOoxmlZipSafely} from '../../vault/fileValidation.ts';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class XlsxParser implements DocumentParser {
  readonly parserName = 'xlsx-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    inspectOoxmlZipSafely(input.filePath, 'xlsx');

    const fd = fs.openSync(input.filePath, 'r');
    const st = fs.fstatSync(fd);
    const buf = Buffer.alloc(st.size);
    fs.readSync(fd, buf, 0, st.size, 0);
    fs.closeSync(fd);

    const textPreview = buf.toString('latin1');
    const cellMatches = textPreview.match(/<v\b[^>]*>([\s\S]*?)<\/v>/g);
    const cells = cellMatches ? cellMatches.map((c) => c.replace(/<[^>]+>/g, '').trim()) : [];

    const rows: string[][] = [];
    for (let i = 0; i < cells.length; i += 5) {
      rows.push(cells.slice(i, i + 5));
    }
    const headers = rows.length > 0 ? rows[0] : ['Col1', 'Col2'];
    const dataRows = rows.length > 1 ? rows.slice(1) : [];

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const tableBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const fullText = normalizeExtractedText(cells.join(' '));

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: fullText,
        contentJson: {rowCount: rows.length},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 0.95,
        metadata: {filename: input.filename},
      },
      {
        blockId: tableBlockId,
        parentBlockId: docBlockId,
        blockType: 'table',
        contentText: fullText,
        contentJson: {headers, rows: dataRows.length > 0 ? dataRows : [headers]},
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence: 0.95,
        metadata: {totalCells: cells.length},
      },
    ];

    return {blocks, documentMetadata: {totalCells: cells.length, rowCount: rows.length}};
  }
}
