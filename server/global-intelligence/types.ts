/**
 * OriginZero Global Intelligence Engine (GIE-02) — Ontology Foundation & Policy Types.
 *
 * Strictly additive types aligned with the approved GIE-01 architecture:
 * - Three-level ontology separation: core (L1) -> domain (L2) -> customer (L3)
 * - Epistemic separation between domain entities and provenance meta-types
 * - Source-level rights, privacy, and commercial/training eligibility metadata
 */

export type OntologyLevel = 'core' | 'domain' | 'customer';

export type OntologyVersionStatus = 'draft' | 'published' | 'deprecated' | 'rolled_back';

export type OntologyTypeCategory =
  | 'domain_entity'
  | 'event'
  | 'artifact'
  | 'epistemic_meta'
  | 'analytical_meta';

export type OntologyPredicateKind = 'domain' | 'taxonomic' | 'epistemic' | 'provenance';

export type OntologyCardinality =
  | 'one_to_one'
  | 'one_to_many'
  | 'many_to_one'
  | 'many_to_many';

export type OntologyPropertyDataType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'uri'
  | 'json'
  | 'enum';

export interface OntologyPropertyDefinition {
  key: string;
  label: string;
  dataType: OntologyPropertyDataType;
  required?: boolean;
  description?: string;
  enumValues?: string[];
  pattern?: string;
  min?: number;
  max?: number;
}

export interface OntologyTypeDefinition {
  typeKey: string;
  uri: string;
  category: OntologyTypeCategory;
  parentTypeUri: string | null;
  label: string;
  description: string;
  isAbstract?: boolean;
  deprecated?: boolean;
  successorUri?: string | null;
  properties: OntologyPropertyDefinition[];
}

export interface OntologyPredicateDefinition {
  predicateKey: string;
  uri: string;
  predicateKind: OntologyPredicateKind;
  domainUris: string[];
  rangeUris: string[];
  cardinality: OntologyCardinality;
  inversePredicateUri?: string | null;
  isTemporal: boolean;
  /**
   * Predicates such as ACQUIRES (derived convenience) or CAUSES must never be
   * auto-confirmed from unverified/MODEL_INFERRED extractions.
   */
  requiresVerifiedForAuto: boolean;
  /** Optional GIE-04 relationship semantics (backward-compatible). */
  directionality?: 'directed' | 'symmetric';
  isSymmetric?: boolean;
  isTransitive?: boolean;
  allowedProperties?: OntologyPropertyDefinition[];
  evidenceRequired?: boolean;
  deprecated?: boolean;
  successorUri?: string | null;
  label: string;
  description: string;
}

export interface OntologyDefinition {
  namespaceUri: string;
  types: OntologyTypeDefinition[];
  predicates: OntologyPredicateDefinition[];
  externalAlignments?: Array<{
    localUri: string;
    externalUri: string;
    relation: 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch';
    standard: string;
  }>;
}

export interface OntologyRecord {
  ontologyId: string;
  level: OntologyLevel;
  namespaceUri: string;
  domainKey: string | null;
  tenantScope: string; // 'global' or 'tenant:<tenantId>'
  parentOntologyId: string | null;
  displayName: string;
  description: string;
  activeVersionId: string | null;
  isActive: boolean;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OntologyVersionRecord {
  versionId: string;
  ontologyId: string;
  semver: string;
  status: OntologyVersionStatus;
  parentVersionId: string | null;
  definition: OntologyDefinition;
  shaclShapesTtl: string;
  contentHashSha256: string;
  releaseNotes: string;
  publishedByUserId: string | null;
  publishedAt: string | null;
  rolledBackFromVersionId: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

export interface OntologyAuditEventRecord {
  auditId: string;
  tenantScope: string;
  ontologyId: string | null;
  versionId: string | null;
  action: string;
  actorType: 'admin' | 'user' | 'api_key' | 'system_seed';
  actorId: string;
  previousVersionId: string | null;
  newVersionId: string | null;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ResolvedOntologyChain {
  ontology: OntologyRecord;
  activeVersion: OntologyVersionRecord;
  chain: Array<{ontology: OntologyRecord; version: OntologyVersionRecord}>;
  typesByUri: Map<string, OntologyTypeDefinition>;
  predicatesByUri: Map<string, OntologyPredicateDefinition>;
}

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface OntologyValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface OntologySnippetResult {
  ontologyId: string;
  semver: string;
  ontologyVersionTag: string;
  types: Array<{
    uri: string;
    typeKey: string;
    category: OntologyTypeCategory;
    parentTypeUri: string | null;
    label: string;
    description: string;
    properties: Array<{key: string; dataType: OntologyPropertyDataType; required: boolean}>;
  }>;
  predicates: Array<{
    uri: string;
    predicateKey: string;
    predicateKind: OntologyPredicateKind;
    domainUris: string[];
    rangeUris: string[];
    cardinality: OntologyCardinality;
    isTemporal: boolean;
    requiresVerifiedForAuto: boolean;
  }>;
}

export type SourceCategory =
  | 'regulatory'
  | 'scientific'
  | 'open_web'
  | 'archive'
  | 'customer_connector'
  | 'upload';

export type RobotsPolicy =
  | 'strict_respect'
  | 'api_contract'
  | 'customer_authorized'
  | 'not_applicable';

export type PrivacyClassification =
  | 'none'
  | 'public_figures_only'
  | 'potential_pii_redact'
  | 'prohibited';

export type SourceLegalBasis =
  | 'public_domain'
  | 'open_licence'
  | 'contractual_consent'
  | 'customer_controller';

export interface SourcePolicyRecord {
  policyId: string;
  sourceKey: string;
  displayName: string;
  sourceCategory: SourceCategory;
  tenantScope: string; // 'global' or 'tenant:<tenantId>'
  ownerName: string;
  sourceUrl: string | null;
  licenceId: string;
  copyrightNotice: string;
  tosUrl: string | null;
  tosReviewedAt: string | null;
  robotsPolicy: RobotsPolicy;
  privacyClassification: PrivacyClassification;
  legalBasis: SourceLegalBasis;
  retentionDays: number;
  deletionRequiredOnRevoke: boolean;
  commercialReuseAllowed: boolean;
  aiTrainingEligible: boolean;
  rateLimitRps: number;
  requiredUserAgent: string | null;
  isActive: boolean;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GieActor {
  tenantId: string;
  userId: string | null;
  apiKeyId: string | null;
  authMode: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
  orgRole: string | null;
  isPlatformAdmin: boolean;
}

export class GieError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, statusCode = 400, code = 'GIE_ERROR', details?: unknown) {
    super(message);
    this.name = 'GieError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
