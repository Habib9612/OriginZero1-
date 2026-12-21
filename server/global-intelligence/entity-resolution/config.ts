/**
 * OriginZero GIE-03 — Configurable Matching Thresholds & Fellegi-Sunter Weights.
 *
 * Notice:
 * - Default weights are informed by Splink/Fellegi-Sunter log-odds principles
 *   (prioritising precision to eliminate dangerous false merges).
 * - `probabilityCalibrated` is strictly `false` by default; callers MUST NOT
 *   interpret the monotonic logistic score as a calibrated empirical probability
 *   until calibrated against their labeled domain evaluation dataset.
 */
import type {ResolutionThresholdConfig} from './types.ts';

export const DEFAULT_RESOLUTION_CONFIG: ResolutionThresholdConfig = {
  profileName: 'gie03-precision-default-v1',
  probabilityCalibrated: false,
  exactMatchScore: 0.97,
  highConfidenceScore: 0.85,
  possibleMatchScore: 0.55,
  ambiguityMargin: 0.08,
  maxCandidates: 50,
  maxBlockingKeys: 24,
  // Conservative negative prior (~1 in 150 random pairs match)
  priorLogOdds: -4.2,
  weights: {
    verifiedIdExact: 9.0,
    unverifiedIdExact: 5.5,
    conflictingIdPenalty: -8.5,
    exactNormalizedName: 3.4,
    highLexical: 2.4,
    mediumLexical: 1.0,
    lowLexicalPenalty: -2.2,
    aliasExact: 2.8,
    acronymAgreement: 1.2,
    transliterationAgreement: 1.6,
    contextMatch: 2.2,
    contextConflictPenalty: -3.2,
    countryMatch: 1.2,
    countryConflictPenalty: -2.6,
    semanticHigh: 1.6,
    semanticMedium: 0.7,
    ontologyExact: 1.1,
    ontologyHierarchy: 0.6,
    ontologySiblingPenalty: -1.4,
    ontologyIncompatiblePenalty: -6.0,
    graphRelationPerShared: 1.1,
    graphRelationCap: 2.8,
    attributeConflictPenalty: -3.5,
  },
  // Mandatory precision safeguards: never auto-merge on name or embedding alone
  allowAutoMergeOnNameAlone: false,
  allowAutoMergeOnEmbeddingAlone: false,
  semanticHighThreshold: 0.86,
  semanticMediumThreshold: 0.72,
  lexicalHighThreshold: 0.88,
  lexicalMediumThreshold: 0.72,
};

export function mergeResolutionConfig(
  overrides?: Partial<Omit<ResolutionThresholdConfig, 'weights'>> & {
    weights?: Partial<ResolutionThresholdConfig['weights']>;
  }
): ResolutionThresholdConfig {
  if (!overrides) return DEFAULT_RESOLUTION_CONFIG;
  return {
    ...DEFAULT_RESOLUTION_CONFIG,
    ...overrides,
    weights: {
      ...DEFAULT_RESOLUTION_CONFIG.weights,
      ...(overrides.weights ?? {}),
    },
  };
}

export function logOddsToScore(logOdds: number): number {
  if (!Number.isFinite(logOdds)) return logOdds > 0 ? 1 : 0;
  // Numerically stable sigmoid
  if (logOdds >= 0) {
    const z = Math.exp(-logOdds);
    return Number((1 / (1 + z)).toFixed(6));
  }
  const z = Math.exp(logOdds);
  return Number((z / (1 + z)).toFixed(6));
}
