/**
 * OriginZero Model Intelligence — Image Parser & OCR Adapter Interface.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {DocumentParser, ParserInput} from '../types.ts';

export interface OcrAdapter {
  extractText(filePath: string, mimeType: string): Promise<{text: string; confidence: number}>;
}

export class ImageParser implements DocumentParser {
  readonly parserName = 'image-parser';
  readonly parserVersion = '1.0.0';
  private ocrAdapter?: OcrAdapter;

  constructor(opts: {ocrAdapter?: OcrAdapter} = {}) {
    this.ocrAdapter = opts.ocrAdapter;
  }

  async parse(input: ParserInput) {
    const st = fs.statSync(input.filePath);
    let ocrText = '';
    let confidence = 1.0;

    if (this.ocrAdapter) {
      try {
        const res = await this.ocrAdapter.extractText(input.filePath, input.mimeType);
        ocrText = res.text;
        confidence = res.confidence;
      } catch {}
    }

    const docBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const imageBlockId = `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const blocks: Array<any> = [
      {
        blockId: docBlockId,
        parentBlockId: null,
        blockType: 'document',
        contentText: ocrText || `[Image asset: ${input.filename}]`,
        contentJson: {byteSize: st.size, mimeType: input.mimeType},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence,
        metadata: {filename: input.filename},
      },
      {
        blockId: imageBlockId,
        parentBlockId: docBlockId,
        blockType: 'image',
        contentText: ocrText,
        contentJson: {byteSize: st.size, mimeType: input.mimeType},
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence,
        metadata: {filename: input.filename, hasOcr: Boolean(ocrText)},
      },
    ];

    return {
      blocks,
      documentMetadata: {
        filename: input.filename,
        byteSize: st.size,
        mimeType: input.mimeType,
        ocrEnabled: Boolean(this.ocrAdapter),
      },
    };
  }
}
