/**
 * OriginZero Model Intelligence — Document Extraction Types & Configuration.
 */

export type BlockType =
  | 'document'
  | 'section'
  | 'heading'
  | 'paragraph'
  | 'table'
  | 'table_row'
  | 'table_cell'
  | 'list'
  | 'list_item'
  | 'code'
  | 'image'
  | 'figure'
  | 'caption'
  | 'page'
  | 'header'
  | 'footer'
  | 'unknown';

export type ExtractionStatus =
  | 'not_processed'
  | 'queued'
  | 'processing'
  | 'extracted'
  | 'failed';

export interface DocumentBlock {
  blockId: string;
  extractionId: string;
  parentBlockId: string | null;
  blockType: BlockType;
  contentText: string;
  contentJson: Record<string, unknown>;
  pageNumber: number | null;
  sourcePosition: number | null;
  boundingBox: string | null;
  confidence: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ExtractionRecord {
  extractionId: string;
  tenantId: string;
  artifactId: string;
  artifactVersionId: string;
  sourceSha256: string;
  parserName: string;
  parserVersion: string;
  extractionVersion: number;
  status: ExtractionStatus;
  documentMetadata: Record<string, unknown>;
  blockCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface TableContentJson {
  headers: string[];
  rows: Array<Array<string | number | boolean | null>>;
  [key: string]: unknown;
}

export interface ParserInput {
  filePath: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  versionId: string;
  artifactId: string;
  tenantId: string;
}

export interface DocumentParser {
  readonly parserName: string;
  readonly parserVersion: string;
  parse(input: ParserInput): Promise<{
    blocks: Omit<DocumentBlock, 'extractionId' | 'createdAt'>[];
    documentMetadata?: Record<string, unknown>;
  }>;
}
