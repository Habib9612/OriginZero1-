/**
 * OriginZero GIE-02 — Deterministic Ontology & Instance Validator.
 *
 * Reuses existing `ajv` + `ajv-formats` (zero new packages) to enforce:
 * - Strict URI namespace boundaries for L1 (core), L2 (domain), and L3 (customer)
 * - Cycle-free strict inheritance from parent ontologies
 * - Epistemic separation (epistemic predicates may only link Claim/Evidence/Trend/Signal/Observation)
 * - Domain/range integrity checks across resolved inheritance chains
 * - Deterministic SHACL Turtle & JSON-LD exports
 * - Compact ODKE+-style ontology snippet generation
 */
import crypto from 'node:crypto';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import type {
  OntologyDefinition,
  OntologyLevel,
  OntologyPredicateDefinition,
  OntologySnippetResult,
  OntologyTypeDefinition,
  OntologyValidationResult,
  ResolvedOntologyChain,
  ValidationIssue,
} from './types.ts';

const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const KEY_REGEX = /^[A-Za-z][A-Za-z0-9_]{1,63}$/;

const ajv = new Ajv({allErrors: true, strict: false});
addFormats(ajv);

export function isValidSemver(semver: string): boolean {
  return SEMVER_REGEX.test(semver.trim());
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function computeOntologyHash(definition: OntologyDefinition): string {
  const canonical = JSON.stringify(definition, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = (value as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return value;
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function expectedNamespacePrefix(
  level: OntologyLevel,
  tenantScope: string,
  domainKey: string | null
): string {
  if (level === 'core') {
    return 'urn:oz:core:';
  }
  if (level === 'domain') {
    return domainKey ? `urn:oz:domain:${domainKey}:` : 'urn:oz:domain:';
  }
  const tenantId = tenantScope.startsWith('tenant:') ? tenantScope.slice(7) : tenantScope;
  return `urn:oz:tenant:${tenantId}:ontology:`;
}

export function validateNamespaceForLevel(
  level: OntologyLevel,
  tenantScope: string,
  domainKey: string | null,
  namespaceUri: string
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const trimmed = namespaceUri.trim();
  const prefix = expectedNamespacePrefix(level, tenantScope, domainKey);

  if (!trimmed.endsWith('#') && !trimmed.endsWith('/')) {
    issues.push({
      code: 'NAMESPACE_TERMINATOR',
      severity: 'error',
      path: 'namespaceUri',
      message: 'Ontology namespaceUri must end with "#" or "/".',
    });
  }
  if (!trimmed.startsWith(prefix)) {
    issues.push({
      code: 'NAMESPACE_ISOLATION_VIOLATION',
      severity: 'error',
      path: 'namespaceUri',
      message: `Level "${level}" ontology namespaceUri must start with "${prefix}".`,
    });
  }
  if (level === 'customer' && tenantScope === 'global') {
    issues.push({
      code: 'CUSTOMER_SCOPE_MUST_BE_TENANT',
      severity: 'error',
      path: 'tenantScope',
      message: 'Customer (L3) ontologies cannot use global tenant scope.',
    });
  }
  if ((level === 'core' || level === 'domain') && tenantScope !== 'global') {
    issues.push({
      code: 'CANONICAL_SCOPE_MUST_BE_GLOBAL',
      severity: 'error',
      path: 'tenantScope',
      message: `Level "${level}" canonical ontologies must belong to global tenant scope.`,
    });
  }
  return issues;
}

function isSubtypeOf(
  childUri: string,
  ancestorUri: string,
  typesByUri: Map<string, OntologyTypeDefinition>
): boolean {
  let cursor: string | null = childUri;
  const visited = new Set<string>();
  while (cursor) {
    if (cursor === ancestorUri) return true;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    cursor = typesByUri.get(cursor)?.parentTypeUri ?? null;
  }
  return false;
}

export function validateOntologyDefinition(params: {
  level: OntologyLevel;
  tenantScope: string;
  domainKey: string | null;
  definition: OntologyDefinition;
  parentTypesByUri?: Map<string, OntologyTypeDefinition>;
  parentPredicatesByUri?: Map<string, OntologyPredicateDefinition>;
}): OntologyValidationResult {
  const issues: ValidationIssue[] = [];
  const {level, tenantScope, domainKey, definition} = params;
  const parentTypes = params.parentTypesByUri ?? new Map<string, OntologyTypeDefinition>();
  const parentPredicates = params.parentPredicatesByUri ?? new Map<string, OntologyPredicateDefinition>();

  issues.push(...validateNamespaceForLevel(level, tenantScope, domainKey, definition.namespaceUri));

  if (!Array.isArray(definition.types) || !Array.isArray(definition.predicates)) {
    issues.push({
      code: 'INVALID_STRUCTURE',
      severity: 'error',
      path: 'definition',
      message: 'Ontology definition must include arrays for types and predicates.',
    });
    return {valid: false, issues};
  }

  const localTypeKeys = new Set<string>();
  const localTypeUris = new Set<string>();
  const combinedTypes = new Map<string, OntologyTypeDefinition>(parentTypes);

  for (let i = 0; i < definition.types.length; i++) {
    const t = definition.types[i];
    const p = `types[${i}]`;
    if (!KEY_REGEX.test(t.typeKey)) {
      issues.push({code: 'INVALID_TYPE_KEY', severity: 'error', path: `${p}.typeKey`, message: `Invalid typeKey "${t.typeKey}".`});
    }
    if (localTypeKeys.has(t.typeKey)) {
      issues.push({code: 'DUPLICATE_TYPE_KEY', severity: 'error', path: `${p}.typeKey`, message: `Duplicate typeKey "${t.typeKey}".`});
    }
    localTypeKeys.add(t.typeKey);

    if (!t.uri.startsWith(definition.namespaceUri)) {
      issues.push({
        code: 'TYPE_NAMESPACE_VIOLATION',
        severity: 'error',
        path: `${p}.uri`,
        message: `Type URI "${t.uri}" must reside inside ontology namespace "${definition.namespaceUri}" (cannot redefine parent/other-tenant terms).`,
      });
    }
    if (localTypeUris.has(t.uri) || parentTypes.has(t.uri)) {
      issues.push({
        code: 'TYPE_OVERRIDE_FORBIDDEN',
        severity: 'error',
        path: `${p}.uri`,
        message: `Type URI "${t.uri}" already exists in this ontology or parent chain.`,
      });
    }
    localTypeUris.add(t.uri);
    combinedTypes.set(t.uri, t);

    // Properties validation
    const propKeys = new Set<string>();
    for (let j = 0; j < (t.properties ?? []).length; j++) {
      const prop = t.properties[j];
      if (!KEY_REGEX.test(prop.key)) {
        issues.push({code: 'INVALID_PROPERTY_KEY', severity: 'error', path: `${p}.properties[${j}].key`, message: `Invalid property key "${prop.key}".`});
      }
      if (propKeys.has(prop.key)) {
        issues.push({code: 'DUPLICATE_PROPERTY_KEY', severity: 'error', path: `${p}.properties[${j}].key`, message: `Duplicate property key "${prop.key}" on type "${t.typeKey}".`});
      }
      propKeys.add(prop.key);
      if (prop.dataType === 'enum' && (!Array.isArray(prop.enumValues) || prop.enumValues.length === 0)) {
        issues.push({code: 'ENUM_VALUES_REQUIRED', severity: 'error', path: `${p}.properties[${j}].enumValues`, message: `Enum property "${prop.key}" must declare non-empty enumValues.`});
      }
      if (prop.pattern) {
        try {
          // Compile check only; reject invalid regex before publishing
          new RegExp(prop.pattern);
        } catch {
          issues.push({code: 'INVALID_PROPERTY_PATTERN', severity: 'error', path: `${p}.properties[${j}].pattern`, message: `Invalid regex pattern on property "${prop.key}".`});
        }
      }
    }
  }

  // Strict inheritance & cycle checks
  for (let i = 0; i < definition.types.length; i++) {
    const t = definition.types[i];
    const p = `types[${i}].parentTypeUri`;
    if (level !== 'core' && !t.parentTypeUri) {
      issues.push({
        code: 'MISSING_PARENT_ANCHOR',
        severity: 'error',
        path: p,
        message: `Level "${level}" type "${t.typeKey}" must declare a parentTypeUri anchored to L1/L2 (prevents disconnected silos).`,
      });
    }
    if (t.parentTypeUri && !combinedTypes.has(t.parentTypeUri)) {
      issues.push({
        code: 'UNKNOWN_PARENT_TYPE',
        severity: 'error',
        path: p,
        message: `Parent type "${t.parentTypeUri}" for "${t.typeKey}" does not exist in this ontology or parent chain.`,
      });
    }
    // Check cycle
    if (t.parentTypeUri) {
      const seen = new Set<string>([t.uri]);
      let cursor: string | null = t.parentTypeUri;
      while (cursor) {
        if (seen.has(cursor)) {
          issues.push({
            code: 'INHERITANCE_CYCLE',
            severity: 'error',
            path: p,
            message: `Inheritance cycle detected involving "${t.uri}" and "${cursor}".`,
          });
          break;
        }
        seen.add(cursor);
        cursor = combinedTypes.get(cursor)?.parentTypeUri ?? null;
      }
      // Enforce category consistency across inheritance
      const parentDef = combinedTypes.get(t.parentTypeUri);
      if (parentDef && parentDef.category !== t.category && !(parentDef.category === 'domain_entity' && t.category === 'event')) {
        issues.push({
          code: 'CATEGORY_MISMATCH',
          severity: 'error',
          path: `types[${i}].category`,
          message: `Type "${t.typeKey}" (${t.category}) cannot inherit from "${parentDef.typeKey}" (${parentDef.category}).`,
        });
      }
    }
  }

  // Predicate checks
  const localPredKeys = new Set<string>();
  const localPredUris = new Set<string>();
  for (let i = 0; i < definition.predicates.length; i++) {
    const pred = definition.predicates[i];
    const p = `predicates[${i}]`;
    if (!KEY_REGEX.test(pred.predicateKey)) {
      issues.push({code: 'INVALID_PREDICATE_KEY', severity: 'error', path: `${p}.predicateKey`, message: `Invalid predicateKey "${pred.predicateKey}".`});
    }
    if (localPredKeys.has(pred.predicateKey)) {
      issues.push({code: 'DUPLICATE_PREDICATE_KEY', severity: 'error', path: `${p}.predicateKey`, message: `Duplicate predicateKey "${pred.predicateKey}".`});
    }
    localPredKeys.add(pred.predicateKey);

    if (!pred.uri.startsWith(definition.namespaceUri)) {
      issues.push({
        code: 'PREDICATE_NAMESPACE_VIOLATION',
        severity: 'error',
        path: `${p}.uri`,
        message: `Predicate URI "${pred.uri}" must reside inside "${definition.namespaceUri}".`,
      });
    }
    if (localPredUris.has(pred.uri) || parentPredicates.has(pred.uri)) {
      issues.push({
        code: 'PREDICATE_OVERRIDE_FORBIDDEN',
        severity: 'error',
        path: `${p}.uri`,
        message: `Predicate URI "${pred.uri}" already exists in this ontology or parent chain.`,
      });
    }
    localPredUris.add(pred.uri);

    if (!pred.domainUris.length || !pred.rangeUris.length) {
      issues.push({
        code: 'MISSING_DOMAIN_OR_RANGE',
        severity: 'error',
        path: p,
        message: `Predicate "${pred.predicateKey}" must declare non-empty domainUris and rangeUris.`,
      });
    }

    for (const dUri of pred.domainUris) {
      const def = combinedTypes.get(dUri);
      if (!def) {
        issues.push({code: 'UNKNOWN_DOMAIN_URI', severity: 'error', path: `${p}.domainUris`, message: `Unknown domain type "${dUri}" on predicate "${pred.predicateKey}".`});
      } else if (pred.predicateKind === 'epistemic' && def.category !== 'epistemic_meta' && def.category !== 'analytical_meta') {
        issues.push({
          code: 'EPISTEMIC_DOMAIN_VIOLATION',
          severity: 'error',
          path: `${p}.domainUris`,
          message: `Epistemic predicate "${pred.predicateKey}" may only originate from epistemic_meta or analytical_meta types, not "${def.typeKey}" (${def.category}).`,
        });
      }
    }
    for (const rUri of pred.rangeUris) {
      const def = combinedTypes.get(rUri);
      if (!def) {
        issues.push({code: 'UNKNOWN_RANGE_URI', severity: 'error', path: `${p}.rangeUris`, message: `Unknown range type "${rUri}" on predicate "${pred.predicateKey}".`});
      } else if (pred.predicateKind === 'epistemic' && def.category !== 'epistemic_meta') {
        issues.push({
          code: 'EPISTEMIC_RANGE_VIOLATION',
          severity: 'error',
          path: `${p}.rangeUris`,
          message: `Epistemic predicate "${pred.predicateKey}" may only target epistemic_meta types, not "${def.typeKey}" (${def.category}).`,
        });
      }
    }
  }

  return {valid: issues.every((iss) => iss.severity !== 'error'), issues};
}

/**
 * Compile properties for a type (including inherited parent properties) into a
 * JSON Schema validated via OriginZero's existing Ajv instance.
 */
export function validateInstanceAgainstOntology(
  chain: ResolvedOntologyChain,
  params: {typeUri: string; properties: Record<string, unknown>}
): OntologyValidationResult {
  const typeDef = chain.typesByUri.get(params.typeUri);
  if (!typeDef) {
    return {
      valid: false,
      issues: [{code: 'UNKNOWN_TYPE', severity: 'error', path: 'typeUri', message: `Type "${params.typeUri}" not found in resolved ontology chain.`}],
    };
  }
  if (typeDef.isAbstract) {
    return {
      valid: false,
      issues: [{code: 'ABSTRACT_TYPE', severity: 'error', path: 'typeUri', message: `Type "${typeDef.typeKey}" is abstract and cannot be instantiated directly.`}],
    };
  }

  // Merge inherited properties from root down to leaf
  const ancestors: OntologyTypeDefinition[] = [];
  const visited = new Set<string>();
  let cursor: OntologyTypeDefinition | undefined = typeDef;
  while (cursor && !visited.has(cursor.uri)) {
    visited.add(cursor.uri);
    ancestors.unshift(cursor);
    cursor = cursor.parentTypeUri ? chain.typesByUri.get(cursor.parentTypeUri) : undefined;
  }

  const schemaProps: Record<string, Record<string, unknown>> = {};
  const required = new Set<string>();

  for (const anc of ancestors) {
    for (const prop of anc.properties ?? []) {
      const def: Record<string, unknown> = {};
      switch (prop.dataType) {
        case 'string': def.type = 'string'; break;
        case 'number': def.type = 'number'; break;
        case 'integer': def.type = 'integer'; break;
        case 'boolean': def.type = 'boolean'; break;
        case 'date': def.type = 'string'; def.format = 'date'; break;
        case 'datetime': def.type = 'string'; def.format = 'date-time'; break;
        case 'uri': def.type = 'string'; def.format = 'uri'; break;
        case 'enum': def.type = 'string'; if (prop.enumValues?.length) def.enum = prop.enumValues; break;
        case 'json': def.type = ['object', 'array', 'string', 'number', 'boolean', 'null']; break;
      }
      if (typeof prop.min === 'number') def.minimum = prop.min;
      if (typeof prop.max === 'number') def.maximum = prop.max;
      if (prop.pattern) def.pattern = prop.pattern;
      schemaProps[prop.key] = def;
      if (prop.required) required.add(prop.key);
    }
  }

  const schema = {
    type: 'object',
    properties: schemaProps,
    required: Array.from(required),
    additionalProperties: false,
  };

  const validate = ajv.compile(schema);
  const ok = validate(params.properties ?? {});
  if (ok) return {valid: true, issues: []};

  const issues: ValidationIssue[] = (validate.errors ?? []).map((err) => ({
    code: `SCHEMA_${(err.keyword || 'INVALID').toUpperCase()}`,
    severity: 'error',
    path: err.instancePath || 'properties',
    message: err.message || 'Schema validation failed.',
  }));
  return {valid: false, issues};
}

/**
 * Verify a candidate `(subjectTypeUri, predicateUri, objectTypeUri)` triple
 * respects predicate domain/range constraints over the resolved ontology chain.
 */
export function validateTripleSignature(
  chain: ResolvedOntologyChain,
  params: {subjectTypeUri: string; predicateUri: string; objectTypeUri: string}
): OntologyValidationResult {
  const pred = chain.predicatesByUri.get(params.predicateUri);
  if (!pred) {
    return {
      valid: false,
      issues: [{code: 'UNKNOWN_PREDICATE', severity: 'error', path: 'predicateUri', message: `Predicate "${params.predicateUri}" not found in resolved ontology chain.`}],
    };
  }
  const issues: ValidationIssue[] = [];
  if (!pred.domainUris.some((d) => isSubtypeOf(params.subjectTypeUri, d, chain.typesByUri))) {
    issues.push({
      code: 'DOMAIN_CONSTRAINT_VIOLATION',
      severity: 'error',
      path: 'subjectTypeUri',
      message: `Subject type "${params.subjectTypeUri}" is not valid for predicate "${pred.predicateKey}" (expected subtype of: ${pred.domainUris.join(', ')}).`,
    });
  }
  if (!pred.rangeUris.some((r) => isSubtypeOf(params.objectTypeUri, r, chain.typesByUri))) {
    issues.push({
      code: 'RANGE_CONSTRAINT_VIOLATION',
      severity: 'error',
      path: 'objectTypeUri',
      message: `Object type "${params.objectTypeUri}" is not valid for predicate "${pred.predicateKey}" (expected subtype of: ${pred.rangeUris.join(', ')}).`,
    });
  }
  return {valid: issues.length === 0, issues};
}

function escapeTtl(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

export function generateShaclTurtle(definition: OntologyDefinition, semver: string): string {
  const lines: string[] = [
    '@prefix sh: <http://www.w3.org/ns/shacl#> .',
    '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
    '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
    `@prefix oz: <${definition.namespaceUri}> .`,
    `# OriginZero GIE-02 SHACL shapes (semver ${semver})`,
    '',
  ];

  const xsdTypeMap: Record<string, string> = {
    string: 'xsd:string',
    number: 'xsd:decimal',
    integer: 'xsd:integer',
    boolean: 'xsd:boolean',
    date: 'xsd:date',
    datetime: 'xsd:dateTime',
    uri: 'xsd:anyURI',
    enum: 'xsd:string',
  };

  for (const t of definition.types) {
    lines.push(`oz:${t.typeKey}Shape a sh:NodeShape ;`);
    lines.push(`  sh:targetClass <${t.uri}> ;`);
    lines.push(`  rdfs:label "${escapeTtl(t.label)}" ;`);
    for (const prop of t.properties ?? []) {
      const parts = [`sh:path oz:${prop.key}`];
      const dt = xsdTypeMap[prop.dataType];
      if (dt) parts.push(`sh:datatype ${dt}`);
      if (prop.required) parts.push('sh:minCount 1');
      if (typeof prop.min === 'number') parts.push(`sh:minInclusive ${prop.min}`);
      if (typeof prop.max === 'number') parts.push(`sh:maxInclusive ${prop.max}`);
      if (prop.pattern) parts.push(`sh:pattern "${escapeTtl(prop.pattern)}"`);
      lines.push(`  sh:property [ ${parts.join(' ; ')} ] ;`);
    }
    lines.push('  .\n');
  }
  return lines.join('\n');
}

export function exportOntologyJsonLd(chain: ResolvedOntologyChain): Record<string, unknown> {
  const {ontology, activeVersion} = chain;
  return {
    '@context': {
      rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
      owl: 'http://www.w3.org/2002/07/owl#',
      skos: 'http://www.w3.org/2004/02/skos/core#',
      prov: 'http://www.w3.org/ns/prov#',
      oz: activeVersion.definition.namespaceUri,
    },
    '@id': activeVersion.definition.namespaceUri,
    '@type': 'owl:Ontology',
    'rdfs:label': ontology.displayName,
    'owl:versionInfo': activeVersion.semver,
    'oz:ontologyId': ontology.ontologyId,
    'oz:level': ontology.level,
    'oz:contentHashSha256': activeVersion.contentHashSha256,
    '@graph': [
      ...activeVersion.definition.types.map((t) => ({
        '@id': t.uri,
        '@type': 'owl:Class',
        'rdfs:label': t.label,
        'rdfs:comment': t.description,
        ...(t.parentTypeUri ? {'rdfs:subClassOf': {'@id': t.parentTypeUri}} : {}),
        'oz:category': t.category,
      })),
      ...activeVersion.definition.predicates.map((p) => ({
        '@id': p.uri,
        '@type': 'owl:ObjectProperty',
        'rdfs:label': p.label,
        'rdfs:comment': p.description,
        'oz:predicateKind': p.predicateKind,
        'rdfs:domain': p.domainUris.map((u) => ({'@id': u})),
        'rdfs:range': p.rangeUris.map((u) => ({'@id': u})),
        'oz:isTemporal': p.isTemporal,
        'oz:requiresVerifiedForAuto': p.requiresVerifiedForAuto,
      })),
    ],
  };
}

export function exportOntologyTurtle(chain: ResolvedOntologyChain): string {
  const {ontology, activeVersion} = chain;
  const lines: string[] = [
    '@prefix owl: <http://www.w3.org/2002/07/owl#> .',
    '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
    `@prefix oz: <${activeVersion.definition.namespaceUri}> .`,
    '',
    `<${activeVersion.definition.namespaceUri}> a owl:Ontology ;`,
    `  rdfs:label "${escapeTtl(ontology.displayName)}" ;`,
    `  owl:versionInfo "${escapeTtl(activeVersion.semver)}" .`,
    '',
  ];
  for (const t of activeVersion.definition.types) {
    lines.push(`<${t.uri}> a owl:Class ;`);
    lines.push(`  rdfs:label "${escapeTtl(t.label)}" ;`);
    lines.push(`  rdfs:comment "${escapeTtl(t.description)}" ;`);
    if (t.parentTypeUri) lines.push(`  rdfs:subClassOf <${t.parentTypeUri}> ;`);
    lines.push('  .\n');
  }
  for (const p of activeVersion.definition.predicates) {
    lines.push(`<${p.uri}> a owl:ObjectProperty ;`);
    lines.push(`  rdfs:label "${escapeTtl(p.label)}" ;`);
    lines.push(`  rdfs:comment "${escapeTtl(p.description)}" ;`);
    lines.push('  .\n');
  }
  return lines.join('\n');
}

/**
 * Build a compact ODKE+-style ontology snippet containing only the requested
 * entity types and directly applicable predicates to prevent LLM schema bloat.
 */
export function buildOntologySnippet(
  chain: ResolvedOntologyChain,
  requestedTypeUrisOrKeys?: string[]
): OntologySnippetResult {
  const allTypes = Array.from(chain.typesByUri.values());
  let selectedTypes: OntologyTypeDefinition[];

  if (requestedTypeUrisOrKeys && requestedTypeUrisOrKeys.length > 0) {
    const wanted = new Set(requestedTypeUrisOrKeys);
    const chosen = new Set<string>();
    for (const t of allTypes) {
      if (wanted.has(t.uri) || wanted.has(t.typeKey)) {
        // Include requested type and its ancestor chain
        let cursor: OntologyTypeDefinition | undefined = t;
        while (cursor && !chosen.has(cursor.uri)) {
          chosen.add(cursor.uri);
          cursor = cursor.parentTypeUri ? chain.typesByUri.get(cursor.parentTypeUri) : undefined;
        }
      }
    }
    selectedTypes = allTypes.filter((t) => chosen.has(t.uri));
  } else {
    selectedTypes = allTypes;
  }

  const selectedUriSet = new Set(selectedTypes.map((t) => t.uri));
  const selectedPredicates = Array.from(chain.predicatesByUri.values()).filter((p) => {
    if (!requestedTypeUrisOrKeys || requestedTypeUrisOrKeys.length === 0) return true;
    return p.domainUris.some((d) => selectedUriSet.has(d)) || p.rangeUris.some((r) => selectedUriSet.has(r));
  });

  const versionTag = chain.chain.map((item) => `${item.ontology.ontologyId}@${item.version.semver}`).join('+');

  return {
    ontologyId: chain.ontology.ontologyId,
    semver: chain.activeVersion.semver,
    ontologyVersionTag: versionTag,
    types: selectedTypes.map((t) => ({
      uri: t.uri,
      typeKey: t.typeKey,
      category: t.category,
      parentTypeUri: t.parentTypeUri,
      label: t.label,
      description: t.description,
      properties: (t.properties ?? []).map((pr) => ({
        key: pr.key,
        dataType: pr.dataType,
        required: Boolean(pr.required),
      })),
    })),
    predicates: selectedPredicates.map((p) => ({
      uri: p.uri,
      predicateKey: p.predicateKey,
      predicateKind: p.predicateKind,
      domainUris: p.domainUris,
      rangeUris: p.rangeUris,
      cardinality: p.cardinality,
      isTemporal: p.isTemporal,
      requiresVerifiedForAuto: p.requiresVerifiedForAuto,
    })),
  };
}
