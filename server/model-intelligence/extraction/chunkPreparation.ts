/**
 * OriginZero Model Intelligence — Chunk Preparation Interface (Phase 2 Stub).
 * Future Phases will consume structured DocumentBlocks to prepare hybrid retrieval chunks.
 */
import type {DocumentBlock} from './types.ts';

export interface ChunkPreparationOptions {
  maxChunkCharacters?: number;
  overlapCharacters?: number;
}

export function prepareBlocksForChunking(
  blocks: DocumentBlock[],
  _options: ChunkPreparationOptions = {}
): Array<{chunkId: string; blockIds: string[]; text: string}> {
  return blocks.map((b, idx) => ({
    chunkId: `chk_${b.blockId}_${idx}`,
    blockIds: [b.blockId],
    text: b.contentText,
  }));
}
