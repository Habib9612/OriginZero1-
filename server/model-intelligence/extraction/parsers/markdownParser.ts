/**
 * OriginZero Model Intelligence — Markdown Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class MarkdownParser implements DocumentParser {
  readonly parserName = 'markdown-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    const raw = fs.readFileSync(input.filePath, 'utf8');
    const normalized = normalizeExtractedText(raw);
    const lines = normalized.split('\n');

    const blocks: Array<any> = [];
    let pos = 0;

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    blocks.push({
      blockId: docBlockId,
      parentBlockId: null,
      blockType: 'document',
      contentText: normalized,
      contentJson: {lines: lines.length},
      pageNumber: 1,
      sourcePosition: pos++,
      boundingBox: null,
      confidence: 1.0,
      metadata: {filename: input.filename},
    });

    let currentSectionId = docBlockId;
    let inCodeBlock = false;
    let codeBuffer: string[] = [];

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        if (inCodeBlock) {
          const codeText = codeBuffer.join('\n');
          const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
          blocks.push({
            blockId,
            parentBlockId: currentSectionId,
            blockType: 'code',
            contentText: codeText,
            contentJson: {},
            pageNumber: 1,
            sourcePosition: pos++,
            boundingBox: null,
            confidence: 1.0,
            metadata: {},
          });
          codeBuffer = [];
          inCodeBlock = false;
        } else {
          inCodeBlock = true;
        }
        continue;
      }

      if (inCodeBlock) {
        codeBuffer.push(line);
        continue;
      }

      const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingText = headingMatch[2].trim();
        const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        blocks.push({
          blockId,
          parentBlockId: docBlockId,
          blockType: 'heading',
          contentText: headingText,
          contentJson: {level},
          pageNumber: 1,
          sourcePosition: pos++,
          boundingBox: null,
          confidence: 1.0,
          metadata: {level},
        });
        currentSectionId = blockId;
        continue;
      }

      if (line.trim().startsWith('- ') || line.trim().startsWith('* ') || /^\d+\.\s+/.test(line.trim())) {
        const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        blocks.push({
          blockId,
          parentBlockId: currentSectionId,
          blockType: 'list_item',
          contentText: line.trim().replace(/^([-*]|\d+\.)\s+/, ''),
          contentJson: {},
          pageNumber: 1,
          sourcePosition: pos++,
          boundingBox: null,
          confidence: 1.0,
          metadata: {},
        });
        continue;
      }

      const trimmed = line.trim();
      if (trimmed) {
        const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        blocks.push({
          blockId,
          parentBlockId: currentSectionId,
          blockType: 'paragraph',
          contentText: trimmed,
          contentJson: {},
          pageNumber: 1,
          sourcePosition: pos++,
          boundingBox: null,
          confidence: 1.0,
          metadata: {},
        });
      }
    }

    return {blocks, documentMetadata: {format: 'markdown'}};
  }
}
