/**
 * OriginZero Model Intelligence — HTML Document Parser (using linkedom).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import {parseHTML} from 'linkedom';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class HtmlParser implements DocumentParser {
  readonly parserName = 'html-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    const {document} = parseHTML(raw);

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const fullText = normalizeExtractedText(document.body?.textContent || document.textContent || '');

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: fullText,
        contentJson: {title: document.querySelector('title')?.textContent || ''},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 1.0,
        metadata: {filename: input.filename},
      },
    ];

    let pos = 1;
    const elements = document.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, table');
    for (const el of Array.from(elements) as Element[]) {
      const tag = el.tagName.toLowerCase();
      const text = normalizeExtractedText(el.textContent || '');
      if (!text && tag !== 'table') continue;

      const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      let blockType: any = 'paragraph';
      let contentJson: any = {};

      if (/^h[1-6]$/.test(tag)) {
        blockType = 'heading';
        contentJson = {level: Number(tag[1])};
      } else if (tag === 'li') {
        blockType = 'list_item';
      } else if (tag === 'table') {
        blockType = 'table';
        const headers: string[] = [];
        const rows: string[][] = [];
        const trs = el.querySelectorAll('tr');
        for (const tr of Array.from(trs) as Element[]) {
          const cells = Array.from(tr.querySelectorAll('th, td')).map((c) =>
            normalizeExtractedText(c.textContent || '')
          );
          if (tr.querySelector('th') && headers.length === 0) {
            headers.push(...cells);
          } else {
            rows.push(cells);
          }
        }
        contentJson = {headers: headers.length > 0 ? headers : rows[0] || [], rows: headers.length > 0 ? rows : rows.slice(1)};
      }

      blocks.push({
        blockId,
        parentBlockId: docBlockId,
        blockType,
        contentText: text,
        contentJson,
        pageNumber: 1,
        sourcePosition: pos++,
        boundingBox: null,
        confidence: 1.0,
        metadata: {tag},
      });
    }

    return {blocks, documentMetadata: {title: document.querySelector('title')?.textContent || ''}};
  }
}
