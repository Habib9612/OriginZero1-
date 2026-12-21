/**
 * OriginZero GIE-04 — Ontology-Backed Relationship Validator.
 *
 * Reuses GIE-02 `validateTripleSignature()` directly (no duplicate validation engine)
 * and layers relationship-specific checks:
 *  - Directionality & symmetric endpoint canonicalization
 *  - Inverse predicate lookup
 *  - Property data-type validation against `allowedProperties`
 *  - Temporal validity (`validFrom <= validUntil`)
 *  - Entity resolution status & existence checks
 */
import crypto from 'node:crypto';
import {validateTripleSignature} from '../ontologyValidator.ts';
import type {
  OntologyPredicateDefinition,
  OntologyPropertyDefinition,
  ResolvedOntologyChain,
  ValidationIssue,
} from '../types.ts';

export interface RelationshipValidationResult {
  valid: boolean;
  predicate: OntologyPredicateDefinition | null;
  unknownPredicate: boolean;
  issues: ValidationIssue[];
  canonicalSubjectId: string | null;
  canonicalObjectId: string | null;
  isSymmetric: boolean;
  isTransitive: boolean;
  inversePredicateUri: string | null;
  temporalConsistent: boolean;
}

export function resolvePredicateFromChain(
  chain: ResolvedOntologyChain,
  predicateKeyOrUri: string
): OntologyPredicateDefinition | null {
  const trimmed = String(predicateKeyOrUri ?? '').trim();
  if (!trimmed) return null;
  const direct = chain.predicatesByUri.get(trimmed);
  if (direct) return direct;
  const upper = trimmed.toUpperCase();
  for (const pred of chain.predicatesByUri.values()) {
    if (pred.predicateKey.toUpperCase() === upper) return pred;
  }
  return null;
}

function validatePropertyValue(prop: OntologyPropertyDefinition, val: unknown): ValidationIssue | null {
  const path = `properties.${prop.key}`;
  switch (prop.dataType) {
    case 'string':
      if (typeof val !== 'string') {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be a string.`};
      }
      if (prop.pattern && !new RegExp(prop.pattern).test(val)) {
        return {code: 'INVALID_PROPERTY_PATTERN', severity: 'error', path, message: `Property "${prop.key}" does not match required pattern.`};
      }
      return null;
    case 'number':
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be a finite number.`};
      }
      if (typeof prop.min === 'number' && val < prop.min) {
        return {code: 'PROPERTY_BELOW_MIN', severity: 'error', path, message: `Property "${prop.key}" must be >= ${prop.min}.`};
      }
      if (typeof prop.max === 'number' && val > prop.max) {
        return {code: 'PROPERTY_ABOVE_MAX', severity: 'error', path, message: `Property "${prop.key}" must be <= ${prop.max}.`};
      }
      return null;
    case 'integer':
      if (typeof val !== 'number' || !Number.isInteger(val)) {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be an integer.`};
      }
      return null;
    case 'boolean':
      if (typeof val !== 'boolean') {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be a boolean.`};
      }
      return null;
    case 'date':
    case 'datetime':
      if (typeof val !== 'string' || Number.isNaN(Date.parse(val))) {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be a valid ISO date/datetime string.`};
      }
      return null;
    case 'uri':
      if (typeof val !== 'string' || !/^https?:\/\//i.test(val)) {
        return {code: 'INVALID_PROPERTY_TYPE', severity: 'error', path, message: `Property "${prop.key}" must be a valid http(s) URI.`};
      }
      return null;
    case 'enum':
      if (typeof val !== 'string' || (prop.enumValues && !prop.enumValues.includes(val))) {
        return {code: 'INVALID_PROPERTY_ENUM', severity: 'error', path, message: `Property "${prop.key}" must be one of: ${(prop.enumValues ?? []).join(', ')}.`};
      }
      return null;
    case 'json':
      return null;
  }
}

export function isPredicateSymmetric(pred: OntologyPredicateDefinition): boolean {
  return Boolean(pred.isSymmetric || pred.directionality === 'symmetric');
}

/**
 * Deterministic canonical assertion key used for deduplication without deleting
 * individual evidence/observation rows. Symmetric predicates sort endpoints so
 * `(A COMPATIBLE_WITH B)` and `(B COMPATIBLE_WITH A)` map to one logical assertion.
 */
export function computeAssertionKey(
  subjectEntityId: string,
  predicateUri: string,
  objectEntityId: string,
  symmetric: boolean
): string {
  const [s, o] = symmetric && subjectEntityId > objectEntityId ? [objectEntityId, subjectEntityId] : [subjectEntityId, objectEntityId];
  return crypto
    .createHash('sha256')
    .update(`${s}|${predicateUri}|${o}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Deterministic fingerprint for duplicate/syndicated article detection.
 */
export function computeContentFingerprint(quote: string, subjectText: string, predicateKey: string, objectText: string): string {
  const norm = (s: string) =>
    String(s ?? '')
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const payload = `${norm(subjectText)}|${norm(predicateKey)}|${norm(objectText)}|${norm(quote)}`;
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function validateRelationshipCandidate(params: {
  chain: ResolvedOntologyChain;
  subjectEntityId: string | null;
  subjectTypeUri: string | null;
  predicateKeyOrUri: string;
  objectEntityId: string | null;
  objectTypeUri: string | null;
  properties?: Record<string, unknown>;
  validFrom?: string | null;
  validUntil?: string | null;
}): RelationshipValidationResult {
  const issues: ValidationIssue[] = [];
  const pred = resolvePredicateFromChain(params.chain, params.predicateKeyOrUri);

  if (!pred) {
    return {
      valid: false,
      predicate: null,
      unknownPredicate: true,
      issues: [
        {
          code: 'UNKNOWN_PREDICATE',
          severity: 'error',
          path: 'predicate',
          message: `Predicate "${params.predicateKeyOrUri}" is not registered in ontology "${params.chain.ontology.ontologyId}". Unknown predicates remain proposals pending review.`,
        },
      ],
      canonicalSubjectId: params.subjectEntityId,
      canonicalObjectId: params.objectEntityId,
      isSymmetric: false,
      isTransitive: false,
      inversePredicateUri: null,
      temporalConsistent: true,
    };
  }

  if (!params.subjectEntityId || !params.objectEntityId) {
    issues.push({
      code: 'UNRESOLVED_ENTITY',
      severity: 'error',
      path: !params.subjectEntityId ? 'subjectEntityId' : 'objectEntityId',
      message: 'Both subject and object must be resolved to GIE-03 entity identities before acceptance.',
    });
  }

  // Reuse GIE-02 authoritative triple domain/range validator
  if (params.subjectTypeUri && params.objectTypeUri) {
    const tripleCheck = validateTripleSignature(params.chain, {
      subjectTypeUri: params.subjectTypeUri,
      predicateUri: pred.uri,
      objectTypeUri: params.objectTypeUri,
    });
    if (!tripleCheck.valid) {
      issues.push(...tripleCheck.issues);
    }
  } else {
    issues.push({
      code: 'MISSING_ENTITY_TYPE',
      severity: 'error',
      path: 'entityTypes',
      message: 'Entity types are required to verify domain and range constraints.',
    });
  }

  // Allowed properties validation
  const props = params.properties ?? {};
  const propKeys = Object.keys(props);
  if (propKeys.length > 0 && pred.allowedProperties) {
    const byKey = new Map(pred.allowedProperties.map((p) => [p.key, p]));
    for (const k of propKeys) {
      const def = byKey.get(k);
      if (!def) {
        issues.push({
          code: 'UNKNOWN_PROPERTY',
          severity: 'warning',
          path: `properties.${k}`,
          message: `Property "${k}" is not declared on predicate "${pred.predicateKey}".`,
        });
        continue;
      }
      const err = validatePropertyValue(def, props[k]);
      if (err) issues.push(err);
    }
    for (const def of pred.allowedProperties) {
      if (def.required && !(def.key in props)) {
        issues.push({
          code: 'REQUIRED_PROPERTY_MISSING',
          severity: 'error',
          path: `properties.${def.key}`,
          message: `Required property "${def.key}" missing on predicate "${pred.predicateKey}".`,
        });
      }
    }
  }

  // Temporal validity bounds check
  let temporalConsistent = true;
  let fromMs: number | null = null;
  let untilMs: number | null = null;
  if (params.validFrom) {
    fromMs = Date.parse(params.validFrom);
    if (Number.isNaN(fromMs)) {
      temporalConsistent = false;
      issues.push({code: 'INVALID_VALID_FROM', severity: 'error', path: 'validFrom', message: `Invalid validFrom timestamp "${params.validFrom}".`});
    }
  }
  if (params.validUntil) {
    untilMs = Date.parse(params.validUntil);
    if (Number.isNaN(untilMs)) {
      temporalConsistent = false;
      issues.push({code: 'INVALID_VALID_UNTIL', severity: 'error', path: 'validUntil', message: `Invalid validUntil timestamp "${params.validUntil}".`});
    }
  }
  if (fromMs !== null && untilMs !== null && fromMs > untilMs) {
    temporalConsistent = false;
    issues.push({
      code: 'TEMPORAL_RANGE_INVALID',
      severity: 'error',
      path: 'validUntil',
      message: `validFrom (${params.validFrom}) must not be after validUntil (${params.validUntil}).`,
    });
  }

  const symmetric = isPredicateSymmetric(pred);
  let canonicalSubjectId = params.subjectEntityId;
  let canonicalObjectId = params.objectEntityId;
  if (symmetric && canonicalSubjectId && canonicalObjectId && canonicalSubjectId > canonicalObjectId) {
    [canonicalSubjectId, canonicalObjectId] = [canonicalObjectId, canonicalSubjectId];
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasError,
    predicate: pred,
    unknownPredicate: false,
    issues,
    canonicalSubjectId,
    canonicalObjectId,
    isSymmetric: symmetric,
    isTransitive: Boolean(pred.isTransitive),
    inversePredicateUri: pred.inversePredicateUri ?? null,
    temporalConsistent,
  };
}
