export {isGieEnabled, getGieConfigSummary} from './config.ts';
export {OntologyStore, SQLITE_GIE_UP_SQL} from './ontologyStore.ts';
export {OntologyService} from './ontologyService.ts';
export {createGieRouter} from './routes.ts';
export {
  validateOntologyDefinition,
  validateInstanceAgainstOntology,
  validateTripleSignature,
  buildOntologySnippet,
  exportOntologyJsonLd,
  exportOntologyTurtle,
  generateShaclTurtle,
  computeOntologyHash,
} from './ontologyValidator.ts';
export * from './types.ts';
export * from './seedOntologies.ts';
export {EntityService, EntityStore, SQLITE_GIE_ENTITIES_UP_SQL} from './entity-resolution/index.ts';
export {createEntityRouter} from './entity-resolution/entityRoutes.ts';
export {
  RelationshipService,
  RelationshipStore,
  GraphQueryEngine,
  SQLITE_GIE_RELATIONSHIPS_UP_SQL,
  RELATIONSHIP_EXT_ONTOLOGY_ID,
  RELATIONSHIP_EXT_NAMESPACE_URI,
  installRelationshipOntologyExtension,
  createRelationshipRouter,
  createGraphRouter,
} from './relationships/index.ts';
export {
  VerificationService,
  VerificationStore,
  SQLITE_GIE_VERIFICATION_UP_SQL,
  createVerificationRouter,
  assessSourceContextually,
  evaluateSourceIndependence,
  runVerificationPipeline,
} from './verification/index.ts';
export {detectContradictions} from './contradictions/index.ts';
export {evaluateFreshness, DEFAULT_FRESHNESS_POLICIES} from './freshness/index.ts';
export {runDeterministicReasoning, REGISTERED_REASONING_RULES} from './reasoning/index.ts';
export {
  AlignmentService,
  AlignmentStore,
  PromotionService,
  registerAlignmentRoutes,
  SQLITE_GIE_ALIGNMENT_UP_SQL,
  applySqliteGieAlignmentSchema,
  computeCandidatesFromChain,
  bumpPatchSemver,
} from './alignment/index.ts';
export {
  AcquisitionService,
  AcquisitionStore,
  registerAcquisitionRoutes,
  extractSignalsFromSource,
  isLlmExtractionEnabled,
  normalizeAndDedupeSignals,
  computeSignalContentHash,
  DEFAULT_MIN_SIGNAL_CONFIDENCE,
  SQLITE_GIE_ACQUISITION_UP_SQL,
  applySqliteGieAcquisitionSchema,
} from './acquisition/index.ts';
