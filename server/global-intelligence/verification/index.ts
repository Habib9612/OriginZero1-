export * from './types.ts';
export {
  VERIFICATION_ALGORITHM_VERSION,
  VERIFICATION_LIMITS,
  DEFAULT_VERIFICATION_CONFIG,
  DEFAULT_FRESHNESS_POLICIES,
  STATUS_TRANSITION_NOTES,
  resolveFreshnessPolicyKey,
} from './config.ts';
export {
  normalizeSourceGroupKey,
  computeEvidenceFingerprint,
  computeQuoteOnlyFingerprint,
  assessSourceContextually,
  evaluateSourceIndependence,
} from './sourceAssessor.ts';
export {
  stageNormalizeClaim,
  stageValidateEntityAndOntology,
  stageEvidenceRetrieval,
  stageAssessEvidenceQuality,
  stageEvaluateIndependence,
  stageDetectContradictions,
  stageEvaluateTemporalFreshness,
  runVerificationPipeline,
} from './verificationPipeline.ts';
export {VerificationStore, SQLITE_GIE_VERIFICATION_UP_SQL} from './verificationStore.ts';
export {VerificationService, type VerificationServiceOptions} from './verificationService.ts';
export {createVerificationRouter} from './verificationRoutes.ts';
