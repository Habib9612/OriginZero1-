/**
 * OriginZero GIE-03 — Multi-Stage Explainable Entity Resolution Pipeline (Stages A–I).
 *
 * Scientific / open-source patterns independently reproduced in pure TypeScript:
 * - BLINK 2-stage architecture: fast candidate retrieval -> fine-grained reranking
 * - Splink / Fellegi-Sunter probabilistic linkage: log-odds evidence weights
 * - RapidFuzz lexical similarity suite: Jaro-Winkler, Levenshtein, Token Sort/Set, Trigram
 * - OntoAligner compatibility: GIE-02 inheritance tree type checking
 * - Optional embedding reuse: uses OriginZero's existing `cosineSimilarity` utility
 *   without migrating storage to pgvector or calling unconfigured external APIs
 *
 * Hard Safety Guarantees:
 * - Conflicting namespace-qualified identifiers ALWAYS return `CONFLICTING_IDENTIFIERS`.
 * - Incompatible ontology types block automatic confirmation.
 * - Name-only or embedding-only matches NEVER auto-confirm (`allowAutoMergeOnNameAlone=false`).
 * - Close competing candidates within `ambiguityMargin` return `AMBIGUOUS`.
 */
import {cosineSimilarity} from '../../model-intelligence/retrieval/semanticRetriever.ts';
import type {ResolvedOntologyChain} from '../types.ts';
import {DEFAULT_RESOLUTION_CONFIG, logOddsToScore} from './config.ts';
import {computeLexicalScores} from './lexicalSimilarity.ts';
import {
  buildTransliterationSkeleton,
  normalizeEntityName,
  normalizeExternalIdentifier,
} from './normalization.ts';
import type {
  AliasKind,
  EntityProfile,
  EntityRelationHint,
  ExternalIdentifierInput,
  MatchSignalBreakdown,
  ResolutionCandidateScore,
  ResolutionDecision,
  ResolutionThresholdConfig,
} from './types.ts';

export interface ResolveInputPayload {
  name: string;
  language?: string;
  proposedTypeUri?: string | null;
  identifiers?: ExternalIdentifierInput[];
  contextText?: string;
  contextKeywords?: string[];
  country?: string;
  relationHints?: EntityRelationHint[];
  embeddingVector?: number[] | null;
  embeddingModel?: string | null;
  embeddingVersion?: string | null;
}

const CONTEXT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'has', 'have',
  'had', 'its', 'their', 'into', 'over', 'after', 'before', 'about', 'under', 'between',
  'been', 'being', 'will', 'would', 'could', 'should', 'also', 'more', 'most', 'other',
  'inc', 'corp', 'ltd', 'llc', 'company', 'group', 'based', 'new', 'said', 'one', 'two',
]);

function tokenizeContext(text: string): Set<string> {
  const out = new Set<string>();
  const cleaned = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ');
  for (const tok of cleaned.split(/\s+/)) {
    if (tok.length >= 3 && !CONTEXT_STOPWORDS.has(tok)) {
      out.add(tok);
    }
  }
  return out;
}

/**
 * Evaluates ontology type compatibility using GIE-02 `ResolvedOntologyChain`.
 */
export function evaluateOntologyCompatibility(
  proposedTypeUri: string | null | undefined,
  candidateTypeUri: string,
  chain: ResolvedOntologyChain
): {compatible: boolean; relation: MatchSignalBreakdown['ontologyRelation']} {
  if (!proposedTypeUri) {
    return {compatible: true, relation: 'unknown'};
  }
  if (proposedTypeUri === candidateTypeUri) {
    return {compatible: true, relation: 'exact'};
  }

  const getAncestors = (uri: string): string[] => {
    const ancestors: string[] = [];
    const seen = new Set<string>();
    let cur: string | null = uri;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const def = chain.typesByUri.get(cur);
      if (!def) break;
      if (def.parentTypeUri) {
        ancestors.push(def.parentTypeUri);
      }
      cur = def.parentTypeUri;
    }
    return ancestors;
  };

  const propDef = chain.typesByUri.get(proposedTypeUri);
  const candDef = chain.typesByUri.get(candidateTypeUri);
  if (!propDef || !candDef) {
    return {compatible: true, relation: 'unknown'};
  }

  // Strictly block merging across epistemic/meta categories and domain entities
  if (propDef.category !== candDef.category) {
    return {compatible: false, relation: 'incompatible'};
  }

  const propAnc = getAncestors(proposedTypeUri);
  const candAnc = getAncestors(candidateTypeUri);

  if (propAnc.includes(candidateTypeUri)) {
    return {compatible: true, relation: 'subtype'};
  }
  if (candAnc.includes(proposedTypeUri)) {
    return {compatible: true, relation: 'supertype'};
  }

  // Check if they share a non-abstract parent or are distinct leaf branches (e.g., Company vs Person)
  const rootOf = (uri: string, ancs: string[]): string => {
    const meaningful = [uri, ...ancs].filter((u) => {
      const d = chain.typesByUri.get(u);
      return d && !d.isAbstract;
    });
    return meaningful[meaningful.length - 1] ?? uri;
  };
  const propRoot = rootOf(proposedTypeUri, propAnc);
  const candRoot = rootOf(candidateTypeUri, candAnc);

  if (propRoot === candRoot) {
    // Same branch (e.g. Company & GovernmentBody both under Organization) — sibling, cautious
    return {compatible: false, relation: 'sibling'};
  }

  return {compatible: false, relation: 'incompatible'};
}

function normalizeCountryCode(raw?: string): string | null {
  if (!raw) return null;
  const c = raw.trim().toLowerCase();
  if (!c) return null;
  const map: Record<string, string> = {
    usa: 'us', 'united states': 'us', 'u.s.': 'us', 'u.s.a.': 'us',
    uk: 'gb', 'united kingdom': 'gb', britain: 'gb',
    france: 'fr', germany: 'de', japan: 'jp', korea: 'kr', 'south korea': 'kr',
    uae: 'ae', 'united arab emirates': 'ae', 'saudi arabia': 'sa', qatar: 'qa',
    china: 'cn', canada: 'ca', switzerland: 'ch', netherlands: 'nl',
  };
  return map[c] ?? c;
}

export function scoreCandidate(
  input: ResolveInputPayload,
  normalizedInput: ReturnType<typeof normalizeEntityName>,
  normalizedInputIds: Array<{namespace: string; normalizedValue: string; isVerified: boolean}>,
  candidate: EntityProfile,
  retrievalSources: string[],
  ontologyChain: ResolvedOntologyChain,
  config: ResolutionThresholdConfig = DEFAULT_RESOLUTION_CONFIG
): ResolutionCandidateScore {
  const evidenceLines: string[] = [];
  const blockReasons: string[] = [];
  const w = config.weights;

  let logOdds = config.priorLogOdds;

  // ---- STAGE B: Namespace-qualified Exact Identifier Matching ----
  let exactVerifiedIdMatch = false;
  let exactUnverifiedIdMatch = false;
  const conflictingIdNamespaces: string[] = [];

  if (normalizedInputIds.length > 0 && candidate.identifiers.length > 0) {
    const candByNs = new Map<string, typeof candidate.identifiers>();
    for (const cid of candidate.identifiers) {
      const list = candByNs.get(cid.namespace) ?? [];
      list.push(cid);
      candByNs.set(cid.namespace, list);
    }

    for (const iid of normalizedInputIds) {
      const existing = candByNs.get(iid.namespace);
      if (!existing || existing.length === 0) continue;
      const matched = existing.find((e) => e.normalizedValue === iid.normalizedValue);
      if (matched) {
        if (iid.isVerified || matched.isVerified) {
          exactVerifiedIdMatch = true;
          evidenceLines.push(`Exact verified identifier agreement (${iid.namespace}:${iid.normalizedValue}).`);
        } else {
          exactUnverifiedIdMatch = true;
          evidenceLines.push(`Identifier agreement (${iid.namespace}:${iid.normalizedValue}, unverified).`);
        }
      } else {
        // Same namespace, different value -> CONFLICT!
        if (!conflictingIdNamespaces.includes(iid.namespace)) {
          conflictingIdNamespaces.push(iid.namespace);
          evidenceLines.push(
            `CONFLICTING identifier in namespace "${iid.namespace}": input "${iid.normalizedValue}" vs candidate "${existing.map((e) => e.normalizedValue).join(', ')}".`
          );
        }
      }
    }
  }

  if (conflictingIdNamespaces.length > 0) {
    logOdds += w.conflictingIdPenalty;
    blockReasons.push(`Conflicting external identifiers in namespace(s): ${conflictingIdNamespaces.join(', ')}.`);
  } else if (exactVerifiedIdMatch) {
    logOdds += w.verifiedIdExact;
  } else if (exactUnverifiedIdMatch) {
    logOdds += w.unverifiedIdExact;
  }

  // ---- STAGE C & D: Canonical Name, Alias, Acronym, Transliteration & Lexical ----
  const canonicalLex = computeLexicalScores(normalizedInput.normalized, candidate.normalizedName);
  let bestAliasSimilarity = 0;
  let matchedAliasText: string | null = null;
  let matchedAliasKind: AliasKind | null = null;
  let acronymAgreement = false;
  let transliterationAgreement = false;

  const inputSkeleton = buildTransliterationSkeleton(
    normalizedInput.transliteration ?? normalizedInput.normalized
  );

  for (const alias of candidate.aliases) {
    const lex = computeLexicalScores(normalizedInput.normalized, alias.normalizedAlias);
    if (lex.combined > bestAliasSimilarity) {
      bestAliasSimilarity = lex.combined;
      matchedAliasText = alias.aliasText;
      matchedAliasKind = alias.aliasKind;
    }

    // Cross-script transliteration skeleton check (never auto-merges alone!)
    const aliasNorm = normalizeEntityName(alias.aliasText, alias.language);
    if (
      normalizedInput.detectedScript !== aliasNorm.detectedScript &&
      inputSkeleton.length >= 3
    ) {
      const aliasTarget = aliasNorm.transliteration ?? aliasNorm.normalized;
      const aliasSkeleton = buildTransliterationSkeleton(aliasTarget);
      if (aliasSkeleton.length >= 3 && inputSkeleton === aliasSkeleton) {
        transliterationAgreement = true;
        matchedAliasText = alias.aliasText;
        matchedAliasKind = 'transliteration';
      }
    }
  }

  // Candidate canonical cross-script transliteration check
  if (!transliterationAgreement && normalizedInput.detectedScript !== candidate.script && inputSkeleton.length >= 3) {
    const candNorm = normalizeEntityName(candidate.canonicalName, candidate.language);
    const candTarget = candNorm.transliteration ?? candNorm.normalized;
    const candSkeleton = buildTransliterationSkeleton(candTarget);
    if (candSkeleton.length >= 3 && inputSkeleton === candSkeleton) {
      transliterationAgreement = true;
      matchedAliasText = candidate.canonicalName;
      matchedAliasKind = 'transliteration';
    }
  }

  // Acronym agreement (e.g., "IBM" vs "International Business Machines")
  const candNormForAcr = normalizeEntityName(candidate.canonicalName, candidate.language);
  const inputCompact = normalizedInput.normalized.replace(/\s+/g, '');
  const candCompact = candidate.normalizedName.replace(/\s+/g, '');
  if (
    (normalizedInput.acronym && normalizedInput.acronym === candCompact) ||
    (candNormForAcr.acronym && candNormForAcr.acronym === inputCompact) ||
    candidate.aliases.some(
      (a) => a.aliasKind === 'acronym' && a.normalizedAlias.replace(/\s+/g, '') === inputCompact
    )
  ) {
    acronymAgreement = true;
    evidenceLines.push('Acronym agreement detected.');
  }

  const bestLexScore = Math.max(canonicalLex.combined, bestAliasSimilarity);
  const exactNormalizedCanonical = normalizedInput.normalized === candidate.normalizedName;
  const exactAlias = bestAliasSimilarity >= 0.999 && matchedAliasText !== null;

  if (exactNormalizedCanonical) {
    logOdds += w.exactNormalizedName;
    evidenceLines.push(`Exact normalized canonical name match ("${candidate.canonicalName}").`);
  } else if (exactAlias) {
    logOdds += w.aliasExact;
    evidenceLines.push(`Exact alias agreement ("${matchedAliasText}", kind=${matchedAliasKind}).`);
  } else if (bestLexScore >= config.lexicalHighThreshold) {
    logOdds += w.highLexical;
    evidenceLines.push(`High lexical similarity (${bestLexScore.toFixed(3)}).`);
  } else if (bestLexScore >= config.lexicalMediumThreshold) {
    logOdds += w.mediumLexical;
    evidenceLines.push(`Moderate lexical similarity (${bestLexScore.toFixed(3)}).`);
  } else if (!exactVerifiedIdMatch && !exactUnverifiedIdMatch && !acronymAgreement && !transliterationAgreement) {
    logOdds += w.lowLexicalPenalty;
  }

  if (acronymAgreement) logOdds += w.acronymAgreement;
  if (transliterationAgreement) {
    logOdds += w.transliterationAgreement;
    evidenceLines.push(`Cross-script transliteration/romanization agreement ("${matchedAliasText}").`);
  }

  // ---- STAGE E: Contextual Disambiguation ----
  const inputCtxTokens = tokenizeContext(
    [input.contextText ?? '', ...(input.contextKeywords ?? [])].join(' ')
  );
  const candCtxTokens = tokenizeContext(
    [
      candidate.description ?? '',
      ...(candidate.contextProfile.domainKeywords ?? []),
      ...(candidate.contextProfile.industries ?? []),
    ].join(' ')
  );

  const matchedContextTerms: string[] = [];
  for (const tok of inputCtxTokens) {
    if (candCtxTokens.has(tok)) matchedContextTerms.push(tok);
  }
  const contextOverlapScore =
    inputCtxTokens.size > 0 && candCtxTokens.size > 0
      ? Number((matchedContextTerms.length / Math.min(inputCtxTokens.size, candCtxTokens.size)).toFixed(4))
      : 0;

  let contextConflictPenalty = 0;
  if (matchedContextTerms.length > 0) {
    const scaled = Math.min(1, matchedContextTerms.length / 2) * w.contextMatch;
    logOdds += scaled;
    evidenceLines.push(`Supporting context keywords: ${matchedContextTerms.slice(0, 6).join(', ')}.`);
  } else if (inputCtxTokens.size >= 2 && candCtxTokens.size >= 2) {
    // Disjoint rich context is mild disambiguating evidence against homonyms (e.g., Apple fruit vs Apple Inc.)
    contextConflictPenalty = w.contextConflictPenalty;
    logOdds += contextConflictPenalty;
    evidenceLines.push('Context terms do not overlap with candidate profile (homonym caution).');
  }

  // Country / jurisdiction check
  let countryAgreement: MatchSignalBreakdown['countryAgreement'] = 'unknown';
  const inputCountry = normalizeCountryCode(input.country);
  const candCountries = (candidate.contextProfile.countries ?? [])
    .concat(candidate.contextProfile.jurisdictions ?? [])
    .map((c) => normalizeCountryCode(c))
    .filter((c): c is string => Boolean(c));
  if (inputCountry && candCountries.length > 0) {
    if (candCountries.includes(inputCountry)) {
      countryAgreement = 'match';
      logOdds += w.countryMatch;
      evidenceLines.push(`Matching country/jurisdiction (${inputCountry.toUpperCase()}).`);
    } else {
      countryAgreement = 'conflict';
      logOdds += w.countryConflictPenalty;
      evidenceLines.push(`Conflicting country/jurisdiction: input "${inputCountry.toUpperCase()}" vs candidate "${candCountries.map((c) => c.toUpperCase()).join(', ')}".`);
    }
  }

  // ---- STAGE F: Semantic Similarity (Reuses existing OriginZero cosineSimilarity) ----
  let semanticSimilarity: number | null = null;
  let semanticModelUsed: string | null = null;
  if (
    input.embeddingVector &&
    input.embeddingVector.length > 0 &&
    candidate.embeddingVector &&
    candidate.embeddingVector.length === input.embeddingVector.length &&
    (!input.embeddingModel || !candidate.embeddingModel || input.embeddingModel === candidate.embeddingModel) &&
    (!input.embeddingVersion || !candidate.embeddingVersion || input.embeddingVersion === candidate.embeddingVersion)
  ) {
    semanticSimilarity = Number(cosineSimilarity(input.embeddingVector, candidate.embeddingVector).toFixed(4));
    semanticModelUsed = candidate.embeddingModel ?? input.embeddingModel ?? 'injected';
    if (semanticSimilarity >= config.semanticHighThreshold) {
      logOdds += w.semanticHigh;
      evidenceLines.push(`High semantic embedding similarity (${semanticSimilarity.toFixed(3)}, ${semanticModelUsed}).`);
    } else if (semanticSimilarity >= config.semanticMediumThreshold) {
      logOdds += w.semanticMedium;
      evidenceLines.push(`Moderate semantic embedding similarity (${semanticSimilarity.toFixed(3)}).`);
    }
  }

  // ---- STAGE G: Ontology Type Compatibility ----
  const ontCheck = evaluateOntologyCompatibility(input.proposedTypeUri, candidate.entityTypeUri, ontologyChain);
  if (ontCheck.relation === 'exact') {
    logOdds += w.ontologyExact;
    evidenceLines.push('Exact ontology type compatibility.');
  } else if (ontCheck.relation === 'subtype' || ontCheck.relation === 'supertype') {
    logOdds += w.ontologyHierarchy;
    evidenceLines.push(`Ontology hierarchy compatibility (${ontCheck.relation}).`);
  } else if (ontCheck.relation === 'sibling') {
    logOdds += w.ontologySiblingPenalty;
    evidenceLines.push('Ontology type mismatch between sibling classes (requires human review).');
    blockReasons.push('Ontology type is a sibling class rather than exact or ancestor/subtype.');
  } else if (ontCheck.relation === 'incompatible') {
    logOdds += w.ontologyIncompatiblePenalty;
    evidenceLines.push('Incompatible ontology types — automatic merge blocked.');
    blockReasons.push(`Incompatible ontology types (${input.proposedTypeUri} vs ${candidate.entityTypeUri}).`);
  }

  // ---- STAGE H: Graph-Aware Relationship Evidence ----
  let graphSharedRelations = 0;
  const graphConflictingAttributes: string[] = [];
  if (input.relationHints && input.relationHints.length > 0 && candidate.knownRelations.length > 0) {
    for (const h of input.relationHints) {
      const hit = candidate.knownRelations.find(
        (kr) =>
          kr.predicateKey === h.predicateKey &&
          ((h.targetEntityId && kr.targetEntityId === h.targetEntityId) ||
            (h.targetName &&
              kr.targetName &&
              normalizeEntityName(h.targetName).normalized === normalizeEntityName(kr.targetName).normalized))
      );
      if (hit) {
        graphSharedRelations++;
      }
    }
    if (graphSharedRelations > 0) {
      const boost = Math.min(w.graphRelationCap, graphSharedRelations * w.graphRelationPerShared);
      logOdds += boost;
      evidenceLines.push(`Graph corroboration: ${graphSharedRelations} shared relationship(s).`);
    }
  }

  // Detect conflicting high-signal attributes (e.g., ticker, cik, country already checked)
  if (conflictingIdNamespaces.length > 0) {
    graphConflictingAttributes.push(...conflictingIdNamespaces.map((ns) => `identifier:${ns}`));
  }
  if (countryAgreement === 'conflict') {
    graphConflictingAttributes.push('country');
  }

  const calibratedScore = logOddsToScore(logOdds);

  // ---- Precision Guardrails ----
  const hasStrongCorroboration =
    exactVerifiedIdMatch ||
    exactUnverifiedIdMatch ||
    matchedContextTerms.length > 0 ||
    countryAgreement === 'match' ||
    graphSharedRelations > 0;

  if (!config.allowAutoMergeOnNameAlone && !hasStrongCorroboration) {
    if (exactNormalizedCanonical || exactAlias || bestLexScore >= config.lexicalHighThreshold) {
      blockReasons.push('Name/alias similarity alone without corroborating identifier, context, country, or graph evidence.');
    }
  }
  if (
    !config.allowAutoMergeOnEmbeddingAlone &&
    !hasStrongCorroboration &&
    semanticSimilarity !== null &&
    semanticSimilarity >= config.semanticMediumThreshold
  ) {
    blockReasons.push('Semantic embedding similarity alone cannot authorize automatic merging.');
  }

  return {
    entityId: candidate.entityId,
    canonicalName: candidate.canonicalName,
    entityTypeUri: candidate.entityTypeUri,
    status: candidate.status,
    retrievalSources,
    signals: {
      exactVerifiedIdMatch,
      exactUnverifiedIdMatch,
      conflictingIdNamespaces,
      canonicalNameSimilarity: canonicalLex.combined,
      bestAliasSimilarity,
      matchedAliasText,
      matchedAliasKind,
      acronymAgreement,
      transliterationAgreement,
      lexicalScore: bestLexScore,
      jaroWinkler: canonicalLex.jaroWinkler,
      levenshteinRatio: canonicalLex.levenshteinRatio,
      tokenSortRatio: canonicalLex.tokenSortRatio,
      tokenSetRatio: canonicalLex.tokenSetRatio,
      trigramJaccard: canonicalLex.trigramJaccard,
      contextOverlapScore,
      contextConflictPenalty,
      matchedContextTerms: matchedContextTerms.slice(0, 12),
      countryAgreement,
      semanticSimilarity,
      semanticModelUsed,
      ontologyCompatible: ontCheck.compatible,
      ontologyRelation: ontCheck.relation,
      graphSharedRelations,
      graphConflictingAttributes,
      logOdds: Number(logOdds.toFixed(4)),
      calibratedScore,
      probabilityCalibrated: config.probabilityCalibrated,
    },
    evidenceLines,
    blockedFromAutoMerge: blockReasons.length > 0,
    blockReasons,
  };
}

/**
 * STAGE I — Final Decision Selection with strict precision-first guardrails.
 */
export function decideResolution(
  scoredCandidates: ResolutionCandidateScore[],
  config: ResolutionThresholdConfig = DEFAULT_RESOLUTION_CONFIG
): {
  decision: ResolutionDecision;
  selected: ResolutionCandidateScore | null;
  explanation: string[];
} {
  if (scoredCandidates.length === 0) {
    return {
      decision: 'NO_MATCH',
      selected: null,
      explanation: ['No candidate entities met blocking or identifier retrieval criteria.'],
    };
  }

  // Sort by calibrated score descending, preferring verified ID matches on ties
  const ranked = [...scoredCandidates].sort((a, b) => {
    if (a.signals.exactVerifiedIdMatch !== b.signals.exactVerifiedIdMatch) {
      return a.signals.exactVerifiedIdMatch ? -1 : 1;
    }
    return b.signals.calibratedScore - a.signals.calibratedScore;
  });

  const top = ranked[0];
  const runnerUp = ranked[1] ?? null;

  // Conflicting external identifiers anywhere in top exact/high candidates MUST trigger investigation
  if (top.signals.conflictingIdNamespaces.length > 0) {
    return {
      decision: 'CONFLICTING_IDENTIFIERS',
      selected: top,
      explanation: [
        `Candidate "${top.canonicalName}" has conflicting external identifier(s) in namespace(s): ${top.signals.conflictingIdNamespaces.join(', ')}.`,
        'Automatic merge halted; routed for human investigation.',
        ...top.evidenceLines,
      ],
    };
  }

  // If any strong lexical/ID candidate has an identifier conflict, report it
  const conflictCandidate = ranked.find(
    (c) =>
      c.signals.conflictingIdNamespaces.length > 0 &&
      (c.signals.canonicalNameSimilarity >= 0.85 || c.signals.bestAliasSimilarity >= 0.85)
  );
  if (conflictCandidate && !top.signals.exactVerifiedIdMatch) {
    return {
      decision: 'CONFLICTING_IDENTIFIERS',
      selected: conflictCandidate,
      explanation: [
        `Name-matching candidate "${conflictCandidate.canonicalName}" conflicts on namespace-qualified identifier(s): ${conflictCandidate.signals.conflictingIdNamespaces.join(', ')}.`,
        'Automatic merge halted; routed for human investigation.',
        ...conflictCandidate.evidenceLines,
      ],
    };
  }

  // Check if top two candidates are ambiguously close (e.g., homonyms Apple Inc. vs Apple fruit)
  if (
    runnerUp &&
    !top.signals.exactVerifiedIdMatch &&
    top.signals.calibratedScore >= config.possibleMatchScore &&
    runnerUp.signals.calibratedScore >= config.possibleMatchScore &&
    Math.abs(top.signals.calibratedScore - runnerUp.signals.calibratedScore) <= config.ambiguityMargin
  ) {
    return {
      decision: 'AMBIGUOUS',
      selected: null,
      explanation: [
        `Top candidates "${top.canonicalName}" (${top.signals.calibratedScore.toFixed(3)}) and "${runnerUp.canonicalName}" (${runnerUp.signals.calibratedScore.toFixed(3)}) are within the ambiguity margin (${config.ambiguityMargin}).`,
        'Additional context or human review is required.',
      ],
    };
  }

  // Exact match: requires verified namespace-qualified identifier AND no ontology incompatibility
  if (
    top.signals.exactVerifiedIdMatch &&
    top.signals.ontologyCompatible &&
    top.signals.calibratedScore >= config.exactMatchScore &&
    !top.blockedFromAutoMerge
  ) {
    return {
      decision: 'EXACT_MATCH',
      selected: top,
      explanation: [
        `Exact match confirmed with "${top.canonicalName}" (score=${top.signals.calibratedScore.toFixed(3)}, calibrated=${config.probabilityCalibrated}).`,
        ...top.evidenceLines,
      ],
    };
  }

  // High confidence match: requires passing threshold AND zero auto-merge blocks
  if (top.signals.calibratedScore >= config.highConfidenceScore && !top.blockedFromAutoMerge) {
    return {
      decision: 'HIGH_CONFIDENCE_MATCH',
      selected: top,
      explanation: [
        `High-confidence match with "${top.canonicalName}" (score=${top.signals.calibratedScore.toFixed(3)}, calibrated=${config.probabilityCalibrated}).`,
        ...top.evidenceLines,
      ],
    };
  }

  // High score but blocked by guardrail (e.g. name-only, ontology mismatch, or transliteration-only)
  if (top.signals.calibratedScore >= config.possibleMatchScore && top.blockedFromAutoMerge) {
    return {
      decision: 'HUMAN_REVIEW_REQUIRED',
      selected: top,
      explanation: [
        `Candidate "${top.canonicalName}" scored ${top.signals.calibratedScore.toFixed(3)} but automatic matching was blocked.`,
        ...top.blockReasons,
        ...top.evidenceLines,
      ],
    };
  }

  if (top.signals.calibratedScore >= config.possibleMatchScore) {
    return {
      decision: 'POSSIBLE_MATCH',
      selected: top,
      explanation: [
        `Possible match with "${top.canonicalName}" (score=${top.signals.calibratedScore.toFixed(3)}). Not sufficient for automatic merge.`,
        ...top.evidenceLines,
      ],
    };
  }

  // Special case: cross-script transliteration skeleton matched even if low lexical score
  if (top.signals.transliterationAgreement) {
    return {
      decision: 'HUMAN_REVIEW_REQUIRED',
      selected: top,
      explanation: [
        `Cross-script transliteration candidate "${top.canonicalName}" surfaced; automatic merge forbidden without verification.`,
        ...top.evidenceLines,
      ],
    };
  }

  return {
    decision: 'NO_MATCH',
    selected: null,
    explanation: [
      `Top candidate "${top.canonicalName}" scored ${top.signals.calibratedScore.toFixed(3)} (below threshold ${config.possibleMatchScore}).`,
      ...top.evidenceLines,
    ],
  };
}

export function prepareInputIdentifiers(identifiers?: ExternalIdentifierInput[]) {
  if (!identifiers || identifiers.length === 0) return [];
  return identifiers
    .filter((i) => i && i.namespace && i.value)
    .map((i) => {
      const norm = normalizeExternalIdentifier(i.namespace, i.value);
      return {
        namespace: norm.namespace,
        rawValue: norm.rawValue,
        normalizedValue: norm.normalizedValue,
        isVerified: Boolean(i.isVerified),
      };
    });
}
