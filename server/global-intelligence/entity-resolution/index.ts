export {DEFAULT_RESOLUTION_CONFIG, mergeResolutionConfig, logOddsToScore} from './config.ts';
export {
  normalizeEntityName,
  normalizeExternalIdentifier,
  detectScript,
  detectLanguageHint,
  transliterateArabic,
  romanizeHangul,
  buildTransliterationSkeleton,
} from './normalization.ts';
export {
  jaroWinklerSimilarity,
  levenshteinDistance,
  levenshteinRatio,
  tokenSortRatio,
  tokenSetRatio,
  trigramJaccard,
  computeLexicalScores,
  generateBlockingKeys,
} from './lexicalSimilarity.ts';
export {
  RECOGNIZER_ALGORITHM_VERSION,
  extractStructuredIdentifiers,
  recognizeEntityMentions,
} from './entityRecognizer.ts';
export {
  evaluateOntologyCompatibility,
  scoreCandidate,
  decideResolution,
  prepareInputIdentifiers,
} from './resolutionPipeline.ts';
export {EntityStore, SQLITE_GIE_ENTITIES_UP_SQL} from './entityStore.ts';
export {EntityService} from './entityService.ts';
export * from './types.ts';
