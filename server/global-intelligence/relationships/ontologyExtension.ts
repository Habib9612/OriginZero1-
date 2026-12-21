/**
 * OriginZero GIE-04 — Governed Relationship Ontology Extension (L2).
 *
 * Strictly preserves published immutable `core.v1` v1.0.0 and existing GIE-02
 * default seed behavior. Installs additional predicates requested by GIE-04
 * (`FOUNDED`, `FOUNDED_BY`, `MANUFACTURES`, `SUPPLIES`, `SUPPLIED_BY`, `FUNDED`,
 * `COMPATIBLE_WITH`, `DESCRIBES`, `OCCURRED_IN`, `ACQUIRED_BY`) through the
 * official governed `createOntology` -> `createDraftVersion` ->
 * `publishVersion(manualReviewConfirmed: true)` workflow.
 */
import type {OntologyService} from '../ontologyService.ts';
import {CORE_NAMESPACE_URI, CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import type {GieActor, OntologyDefinition} from '../types.ts';

export const RELATIONSHIP_EXT_ONTOLOGY_ID = 'domain.relationships';
export const RELATIONSHIP_EXT_NAMESPACE_URI = 'urn:oz:domain:relationships:v1#';

const c = (term: string) => `${CORE_NAMESPACE_URI}${term}`;
const r = (term: string) => `${RELATIONSHIP_EXT_NAMESPACE_URI}${term}`;

export const RELATIONSHIP_EXTENSION_V1_DEFINITION: OntologyDefinition = {
  namespaceUri: RELATIONSHIP_EXT_NAMESPACE_URI,
  types: [
    {
      typeKey: 'Patent',
      uri: r('Patent'),
      category: 'artifact',
      parentTypeUri: c('Document'),
      label: 'Patent',
      description: 'Granted or published patent filing describing a technical invention.',
      properties: [
        {key: 'patentNumber', label: 'Patent Number', dataType: 'string'},
        {key: 'jurisdiction', label: 'Jurisdiction', dataType: 'string'},
      ],
    },
    {
      typeKey: 'Project',
      uri: r('Project'),
      category: 'domain_entity',
      parentTypeUri: c('Entity'),
      label: 'Project',
      description: 'Research, commercial, or open-source initiative funded or operated by organizations.',
      properties: [{key: 'projectCode', label: 'Project Code', dataType: 'string'}],
    },
  ],
  predicates: [
    {
      predicateKey: 'FOUNDED',
      uri: r('FOUNDED'),
      predicateKind: 'domain',
      domainUris: [c('Person'), c('Organization')],
      rangeUris: [c('Organization'), r('Project')],
      cardinality: 'many_to_many',
      inversePredicateUri: r('FOUNDED_BY'),
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      allowedProperties: [{key: 'role', label: 'Role', dataType: 'string'}],
      label: 'founded',
      description: 'Indicates that a person or organization founded an organization or project.',
    },
    {
      predicateKey: 'FOUNDED_BY',
      uri: r('FOUNDED_BY'),
      predicateKind: 'domain',
      domainUris: [c('Organization'), r('Project')],
      rangeUris: [c('Person'), c('Organization')],
      cardinality: 'many_to_many',
      inversePredicateUri: r('FOUNDED'),
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      label: 'founded by',
      description: 'Inverse of FOUNDED.',
    },
    {
      predicateKey: 'MANUFACTURES',
      uri: r('MANUFACTURES'),
      predicateKind: 'domain',
      domainUris: [c('Organization')],
      rangeUris: [c('Product'), c('Material'), c('System')],
      cardinality: 'one_to_many',
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      allowedProperties: [
        {key: 'facility', label: 'Facility', dataType: 'string'},
        {key: 'capacity', label: 'Capacity', dataType: 'string'},
      ],
      label: 'manufactures',
      description: 'Indicates that an organization manufactures a physical product, material, or system.',
    },
    {
      predicateKey: 'SUPPLIES',
      uri: r('SUPPLIES'),
      predicateKind: 'domain',
      domainUris: [c('Organization')],
      rangeUris: [c('Organization'), c('Product'), c('System')],
      cardinality: 'many_to_many',
      inversePredicateUri: r('SUPPLIED_BY'),
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      allowedProperties: [{key: 'component', label: 'Component Supplied', dataType: 'string'}],
      label: 'supplies',
      description: 'Commercial supply-chain relationship.',
    },
    {
      predicateKey: 'SUPPLIED_BY',
      uri: r('SUPPLIED_BY'),
      predicateKind: 'domain',
      domainUris: [c('Organization'), c('Product'), c('System')],
      rangeUris: [c('Organization')],
      cardinality: 'many_to_many',
      inversePredicateUri: r('SUPPLIES'),
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      label: 'supplied by',
      description: 'Inverse of SUPPLIES.',
    },
    {
      predicateKey: 'FUNDED',
      uri: r('FUNDED'),
      predicateKind: 'domain',
      domainUris: [c('Organization'), c('Person')],
      rangeUris: [c('Organization'), r('Project'), c('ResearchInstitution')],
      cardinality: 'many_to_many',
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      allowedProperties: [
        {key: 'amountUsd', label: 'Amount (USD)', dataType: 'number', min: 0},
        {key: 'program', label: 'Grant or Round', dataType: 'string'},
      ],
      label: 'funded',
      description: 'Financial backing or grant relationship.',
    },
    {
      predicateKey: 'COMPATIBLE_WITH',
      uri: r('COMPATIBLE_WITH'),
      predicateKind: 'domain',
      domainUris: [c('Product'), c('System'), c('Technology'), c('Material')],
      rangeUris: [c('Product'), c('System'), c('Technology'), c('Material')],
      cardinality: 'many_to_many',
      directionality: 'symmetric',
      isSymmetric: true,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      allowedProperties: [{key: 'standard', label: 'Compatibility Standard', dataType: 'string'}],
      label: 'compatible with',
      description: 'Symmetric interoperability or compatibility between products, systems, or components.',
    },
    {
      predicateKey: 'DESCRIBES',
      uri: r('DESCRIBES'),
      predicateKind: 'domain',
      domainUris: [c('Document'), r('Patent')],
      rangeUris: [c('Technology'), c('Product'), c('Concept'), c('System'), c('Material')],
      cardinality: 'many_to_many',
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: false,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      label: 'describes',
      description: 'Document or patent formally describes a technology, product, or concept.',
    },
    {
      predicateKey: 'OCCURRED_IN',
      uri: r('OCCURRED_IN'),
      predicateKind: 'domain',
      domainUris: [c('Event')],
      rangeUris: [c('Location')],
      cardinality: 'many_to_many',
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: false,
      evidenceRequired: true,
      label: 'occurred in',
      description: 'Associates an event with the location where it took place.',
    },
    {
      predicateKey: 'ACQUIRED_BY',
      uri: r('ACQUIRED_BY'),
      predicateKind: 'domain',
      domainUris: [c('Organization'), c('Asset'), c('Product')],
      rangeUris: [c('Organization')],
      cardinality: 'many_to_many',
      inversePredicateUri: c('ACQUIRES'),
      directionality: 'directed',
      isSymmetric: false,
      isTransitive: false,
      isTemporal: true,
      requiresVerifiedForAuto: true,
      evidenceRequired: true,
      label: 'acquired by',
      description: 'Inverse of core ACQUIRES; requires verified evidence for automatic confirmation.',
    },
  ],
};

/**
 * Explicitly registers and publishes `domain.relationships` v1.0.0 via GIE-02's
 * governed workflow (requires platform admin and manualReviewConfirmed=true).
 * Idempotent if already published.
 */
export async function installRelationshipOntologyExtension(
  ontologyService: OntologyService,
  adminActor: GieActor
): Promise<{ontologyId: string; versionId: string; semver: string}> {
  await ontologyService.ensureSeeded();
  const existing = await ontologyService.store.getOntologyById(RELATIONSHIP_EXT_ONTOLOGY_ID);
  if (existing && existing.activeVersionId) {
    const ver = await ontologyService.store.getVersionById(existing.activeVersionId);
    if (ver) {
      return {ontologyId: existing.ontologyId, versionId: ver.versionId, semver: ver.semver};
    }
  }

  if (!existing) {
    await ontologyService.createOntology(
      {
        ontologyId: RELATIONSHIP_EXT_ONTOLOGY_ID,
        level: 'domain',
        domainKey: 'relationships',
        namespaceUri: RELATIONSHIP_EXT_NAMESPACE_URI,
        parentOntologyId: CORE_ONTOLOGY_ID,
        displayName: 'Relationship Semantics Ontology (L2)',
        description:
          'Governed GIE-04 predicate extension adding FOUNDED, MANUFACTURES, SUPPLIES, FUNDED, COMPATIBLE_WITH (symmetric), DESCRIBES, OCCURRED_IN, and inverse predicates.',
      },
      adminActor
    );
  }

  const {version, validation} = await ontologyService.createDraftVersion(
    RELATIONSHIP_EXT_ONTOLOGY_ID,
    {
      semver: '1.0.0',
      definition: RELATIONSHIP_EXTENSION_V1_DEFINITION,
      releaseNotes: 'Governed GIE-04 relationship predicates extension.',
      automatedProposal: false,
    },
    adminActor
  );
  if (!validation.valid) {
    throw new Error(`Relationship ontology extension failed validation: ${JSON.stringify(validation.issues)}`);
  }

  const published = await ontologyService.publishVersion(
    RELATIONSHIP_EXT_ONTOLOGY_ID,
    version.versionId,
    {manualReviewConfirmed: true, releaseNotes: 'Published governed GIE-04 relationship extension.'},
    adminActor
  );

  return {
    ontologyId: published.ontology.ontologyId,
    versionId: published.version.versionId,
    semver: published.version.semver,
  };
}
