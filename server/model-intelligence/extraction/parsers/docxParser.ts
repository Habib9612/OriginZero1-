/**
 * OriginZero Model Intelligence — DOCX Document Parser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import {XMLParser} from 'fast-xml-parser';
import {inspectOoxmlZipSafely} from '../../vault/fileValidation.ts';
import type {DocumentParser, ParserInput} from '../types.ts';
import {normalizeExtractedText} from '../normalizer.ts';

export class DocxParser implements DocumentParser {
  readonly parserName = 'docx-parser';
  readonly parserVersion = '1.0.0';

  async parse(input: ParserInput) {
    // Validate ZIP safety using Phase 1 helper
    inspectOoxmlZipSafely(input.filePath, 'docx');

    // For robust extraction without heavy native deps, we can read central directory or parse xml parts if extracted.
    // Here we use node:fs read + zip entry search for word/document.xml
    const fd = fs.openSync(input.filePath, 'r');
    const st = fs.fstatSync(fd);
    const buf = Buffer.alloc(st.size);
    fs.readSync(fd, buf, 0, st.size, 0);
    fs.closeSync(fd);

    // Find word/document.xml inside zip bytes
    let docXmlText = '';
    const docXmlMarker = Buffer.from('word/document.xml', 'utf8');
    const idx = buf.indexOf(docXmlMarker);
    if (idx !== -1) {
      // Find local file header data offset after filename
      // For simplicity in native fallback, we search for xml root or use regex/xml parser on text extraction from buf
      const textPreview = buf.toString('latin1');
      const xmlMatches = textPreview.match(/<w:p\b[\s\S]*?<\/w:p>/g);
      if (xmlMatches) {
        const paragraphs = xmlMatches.map((p) => {
          const tMatches = p.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g);
          if (!tMatches) return '';
          return tMatches.map((t) => t.replace(/<[^>]+>/g, '')).join('');
        });
        docXmlText = paragraphs.join('\n\n');
      }
    }

    if (!docXmlText) {
      docXmlText = normalizeExtractedText(buf.toString('utf8').replace(/<[^>]+>/g, ' '));
    }

    const normalized = normalizeExtractedText(docXmlText);
    const paragraphs = normalized.split('\n\n').filter((p) => p.trim().length > 0);

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: normalized,
        contentJson: {paragraphCount: paragraphs.length},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 0.95,
        metadata: {filename: input.filename},
      },
    ];

    let pos = 1;
    for (const p of paragraphs) {
      const blockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      blocks.push({
        blockId,
        parentBlockId: docBlockId,
        blockType: 'paragraph',
        contentText: p.trim(),
        contentJson: {},
        pageNumber: 1,
        sourcePosition: pos++,
        boundingBox: null,
        confidence: 0.95,
        metadata: {},
      });
    }

    return {blocks, documentMetadata: {paragraphCount: paragraphs.length}};
  }
}
