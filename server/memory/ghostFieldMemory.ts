/** Ghost field memory — agent browser working memory (re-exports). */
export * from './ghostFieldCore.ts';
export {
  ingestRetrievalIntoGhostFields,
  readGhostFieldsForUrl,
  getGhostFieldHistory,
} from './ghostFieldStore.ts';
