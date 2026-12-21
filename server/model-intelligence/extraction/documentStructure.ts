/**
 * OriginZero Model Intelligence — Document Structure Validation & Hierarchy helpers.
 */
import type {DocumentBlock} from './types.ts';

export function validateDocumentBlocks(blocks: Array<Partial<DocumentBlock>>): void {
  if (!Array.isArray(blocks)) {
    throw new Error('Document blocks must be an array.');
  }
  if (blocks.length > 50_000) {
    throw new Error('Document exceeds maximum block count limit of 50,000 blocks.');
  }
  for (const b of blocks) {
    if (!b.blockId || typeof b.blockId !== 'string') {
      throw new Error('Each document block requires a valid blockId string.');
    }
    if (!b.blockType || typeof b.blockType !== 'string') {
      throw new Error(`Block ${b.blockId} is missing a valid blockType.`);
    }
  }
}
