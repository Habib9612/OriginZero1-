/** Ghost field memory — agent browser working memory (re-exports). */
export * from './ghostFieldCore.ts';
export {
  ingestRetrievalIntoGhostFields,
  ingestRetrievalIntoGhostFieldsAsync,
  readGhostFieldsForUrl,
  readGhostFieldsForUrlAsync,
  getGhostFieldHistory,
  getGhostFieldHistoryAsync,
} from './ghostFieldStore.ts';
