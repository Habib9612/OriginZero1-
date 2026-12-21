/**
 * OriginZero Model Intelligence — Extraction Parser Registry.
 */
import type {DocumentParser} from './types.ts';
import {TextParser} from './parsers/textParser.ts';
import {MarkdownParser} from './parsers/markdownParser.ts';
import {CsvParser} from './parsers/csvParser.ts';
import {JsonParser} from './parsers/jsonParser.ts';
import {HtmlParser} from './parsers/htmlParser.ts';
import {XmlParser} from './parsers/xmlParser.ts';
import {DocxParser} from './parsers/docxParser.ts';
import {XlsxParser} from './parsers/xlsxParser.ts';
import {PptxParser} from './parsers/pptxParser.ts';
import {PdfParser} from './parsers/pdfParser.ts';
import {ImageParser} from './parsers/imageParser.ts';

export class ExtractionRegistry {
  private parsers = new Map<string, DocumentParser>();

  constructor() {
    this.register('txt', new TextParser());
    this.register('md', new MarkdownParser());
    this.register('markdown', new MarkdownParser());
    this.register('csv', new CsvParser());
    this.register('json', new JsonParser());
    this.register('html', new HtmlParser());
    this.register('htm', new HtmlParser());
    this.register('xml', new XmlParser());
    this.register('docx', new DocxParser());
    this.register('xlsx', new XlsxParser());
    this.register('pptx', new PptxParser());
    this.register('pdf', new PdfParser());
    this.register('png', new ImageParser());
    this.register('jpg', new ImageParser());
    this.register('jpeg', new ImageParser());
    this.register('gif', new ImageParser());
    this.register('webp', new ImageParser());
    this.register('bmp', new ImageParser());
    this.register('tiff', new ImageParser());
    this.register('tif', new ImageParser());
  }

  register(extension: string, parser: DocumentParser): void {
    this.parsers.set(extension.trim().toLowerCase(), parser);
  }

  getParser(extension: string): DocumentParser | null {
    const ext = extension.trim().toLowerCase().replace(/^\./, '');
    return this.parsers.get(ext) || null;
  }

  getSupportedExtensions(): string[] {
    return Array.from(this.parsers.keys());
  }
}
