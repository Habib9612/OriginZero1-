/**
 * OriginZero GIE-05 — Configurable Verification Thresholds, Freshness Policies & Guardrails.
 *
 * Notice:
 * - `probabilityCalibrated` is strictly `false`. Confidence components are
 *   transparent heuristic signals, NOT empirically calibrated probabilities.
 * - Conservative precision bias: prioritize avoiding false verification over
 *   maximizing the number of `VERIFIED` claims.
 */
import type {FreshnessPolicy} from './types.ts';

export const VERIFICATION_ALGORITHM_VERSION = 'gie05-verification-v1.0.0';

export const VERIFICATION_LIMITS = {
  maxQuoteChars: 4_000,
  maxWordingChars: 4_000,
  maxEvidencePerClaim: 50,
  maxClaimsPerBatch: 100,
  maxReasoningInputClaims: 100,
  maxReasoningDerivationsPerRun: 50,
  maxReviewNotesChars: 2_000,
} as const;

export const DEFAULT_VERIFICATION_CONFIG = {
  probabilityCalibrated: false as const,
  minSourceQualityForSupported: 0.55,
  minIndependentSourcesForCorroborated: 2,
  minIndependentSourcesForAutoVerified: 2,
  minSourceQualityForAutoVerified: 0.72,
  minEntityResolutionForAutoVerified: 0.85,
  minExtractionForAutoVerified: 0.80,
  numericRelativeTolerance: 0.02, // 2% tolerance avoids rounding false conflicts
  highImpactPredicateKeys: [
    'ACQUIRES',
    'ACQUIRED_BY',
    'CAUSES',
    'REGULATED_BY',
    'VULNERABLE_TO',
    'SUPERSEDES',
    'HOLDS_STAKE_IN',
    'AUDITED_BY',
    'TREATS',
    'CONTRAINDICATED_FOR',
  ],
  exclusiveSingleValuePredicates: [
    'FOUNDED_YEAR',
    'FOUNDED_IN',
    'CEO',
    'HAS_CEO',
    'PRICE',
    'PRODUCT_PRICE',
    'REVENUE',
    'HEADQUARTERED_IN',
    'STOCK_PRICE',
  ],
  weights: {
    sourceQuality: 0.30,
    evidenceDirectness: 0.20,
    extraction: 0.15,
    entityResolution: 0.15,
    corroboration: 0.20,
    contradictionPenaltyMax: 0.45,
  },
};

export const DEFAULT_FRESHNESS_POLICIES: Record<string, FreshnessPolicy> = {
  company_registration: {
    policyKey: 'company_registration',
    label: 'Company Registration & Founding',
    recentVerificationDays: 365,
    expirationDays: null,
    historicallyStable: true,
    notes: 'Relatively stable legal identity or founding attribute; verify annually.',
  },
  executive_role: {
    policyKey: 'executive_role',
    label: 'Executive Leadership / CEO',
    recentVerificationDays: 90,
    expirationDays: 540,
    historicallyStable: false,
    notes: 'Leadership roles change over time; re-verify quarterly.',
  },
  stock_price: {
    policyKey: 'stock_price',
    label: 'Market / Stock Price',
    recentVerificationDays: 1,
    expirationDays: 7,
    historicallyStable: false,
    notes: 'Highly volatile market figure; stale rapidly without recent timestamp.',
  },
  product_price: {
    policyKey: 'product_price',
    label: 'Product Pricing',
    recentVerificationDays: 30,
    expirationDays: 180,
    historicallyStable: false,
    notes: 'Pricing can change frequently; flag older observations as stale or expired.',
  },
  product_availability: {
    policyKey: 'product_availability',
    label: 'Product Availability',
    recentVerificationDays: 14,
    expirationDays: 90,
    historicallyStable: false,
    notes: 'Availability shifts frequently based on inventory and lifecycle.',
  },
  scientific_publication: {
    policyKey: 'scientific_publication',
    label: 'Scientific Publication',
    recentVerificationDays: 730,
    expirationDays: null,
    historicallyStable: true,
    notes: 'Historically stable publication record, though conclusions may later be challenged.',
  },
  supplier_relationship: {
    policyKey: 'supplier_relationship',
    label: 'Supplier / Commercial Relationship',
    recentVerificationDays: 180,
    expirationDays: 730,
    historicallyStable: false,
    notes: 'Commercial supply chains evolve; periodically confirm current validity.',
  },
  financial_metric: {
    policyKey: 'financial_metric',
    label: 'Financial Metric / Filing',
    recentVerificationDays: 120,
    expirationDays: null,
    historicallyStable: true,
    notes: 'Period-scoped financial metrics remain historically valid for their reported period.',
  },
  general: {
    policyKey: 'general',
    label: 'General Claim',
    recentVerificationDays: 180,
    expirationDays: 730,
    historicallyStable: false,
    notes: 'Default balanced freshness policy.',
  },
};

export function resolveFreshnessPolicyKey(claimCategory: string, predicateKey: string): string {
  const cat = (claimCategory || '').trim().toLowerCase();
  if (cat && DEFAULT_FRESHNESS_POLICIES[cat]) return cat;

  const pred = (predicateKey || '').trim().toUpperCase();
  if (pred.includes('STOCK_PRICE') || pred === 'SHARE_PRICE') return 'stock_price';
  if (pred.includes('PRICE') || pred === 'COSTS') return 'product_price';
  if (pred.includes('AVAILABILITY') || pred === 'IN_STOCK') return 'product_availability';
  if (pred.includes('CEO') || pred.includes('EXECUTIVE') || pred === 'LED_BY') return 'executive_role';
  if (pred.includes('FOUNDED') || pred.includes('REGISTERED') || pred === 'INCORPORATED_IN') {
    return 'company_registration';
  }
  if (pred.includes('SUPPL') || pred.includes('MANUFACTURES') || pred.includes('PARTNERS_WITH')) {
    return 'supplier_relationship';
  }
  if (pred.includes('REVENUE') || pred.includes('METRIC') || pred.includes('FUNDED')) {
    return 'financial_metric';
  }
  if (pred.includes('CITES') || pred.includes('PUBLISH') || pred.includes('DESCRIBES')) {
    return 'scientific_publication';
  }
  return 'general';
}

/**
 * Valid status transition documentation (enforced conservatively in pipeline/service):
 * - No status may jump straight to VERIFIED purely from an LLM flag.
 * - Duplicate/syndicated reprints NEVER promote SUPPORTED -> CORROBORATED.
 * - Inferences remain INFERRED (unless explicitly reviewed and substantiated with direct evidence).
 * - Contradicting evidence moves VERIFIED / CORROBORATED / SUPPORTED -> CONTESTED or CONTRADICTED.
 * - Expired validity windows move current claims -> OUTDATED or HISTORICAL (never silently deleted).
 */
export const STATUS_TRANSITION_NOTES = {
  autoVerifyRequiresIndependentSources: true,
  syndicationCountsAsIndependent: false,
  llmCanIndependentlyVerify: false,
  inferencesAutoPromoteToVerified: false,
  preserveAllHistoricalAssessments: true,
} as const;
