/**
 * OriginZero Model Intelligence — Strict Citation Validator.
 *
 * Never trusts model-proposed citations directly. Every `[ev_...]` reference in
 * the generated answer is verified strictly against the authorized retrieval hits
 * passed into the model for this specific request:
 *  - Valid IDs resolve strictly to real `GovernedEvidenceRef` metadata (source SHA,
 *    extractionId, chunkId, blockIds, pageNumber or null, spaceId).
 *  - Fabricated, malformed, or unauthorized IDs are stripped from the answer text
 *    and recorded in `confidence.strippedInvalidCitations`.
 *  - Confidence (`supported` | `limited` | `insufficient`) is computed
 *    deterministically by OriginZero, never by the model.
 */
import type {GovernedRetrievalResultItem} from '../retrieval/types.ts';
import type {GroundedConfidence, ValidatedCitation, WorkspaceBehaviorMode} from './types.ts';

const CITATION_TOKEN_REGEX = /\[(ev_[A-Za-z0-9_-]{4,64})\]/g;

export interface CitationValidationResult {
  cleanedAnswer: string;
  citations: ValidatedCitation[];
  confidence: GroundedConfidence;
}

export function validateAnswerCitations(input: {
  rawAnswer: string;
  authorizedHits: GovernedRetrievalResultItem[];
  behaviorMode: WorkspaceBehaviorMode;
}): CitationValidationResult {
  const hitByEvidenceId = new Map<string, GovernedRetrievalResultItem>();
  for (const hit of input.authorizedHits) {
    hitByEvidenceId.set(hit.evidence.evidenceId, hit);
  }

  const verifiedMap = new Map<string, ValidatedCitation>();
  const strippedInvalid = new Set<string>();

  const cleanedAnswer = input.rawAnswer
    .replace(CITATION_TOKEN_REGEX, (fullMatch, evId: string) => {
      const hit = hitByEvidenceId.get(evId);
      if (!hit || !hit.evidence.verified) {
        strippedInvalid.add(evId);
        return '';
      }
      if (!verifiedMap.has(evId)) {
        verifiedMap.set(evId, {
          evidenceId: hit.evidence.evidenceId,
          artifactId: hit.evidence.artifactId,
          artifactVersionId: hit.evidence.artifactVersionId,
          sourceSha256: hit.evidence.sourceSha256,
          extractionId: hit.evidence.extractionId,
          chunkId: hit.evidence.chunkId,
          blockIds: [...hit.evidence.blockIds],
          document: hit.document,
          pageNumber: hit.evidence.pageNumber ?? null,
          spaceId: hit.spaceId,
          governanceRepresentation: hit.governanceRepresentation,
          isTrainingBlocked: hit.isTrainingBlocked,
          verified: true,
          snippet: hit.text.slice(0, 320),
        });
      }
      return fullMatch;
    })
    // Tidy stray double spaces left by stripped tokens
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\./g, '.')
    .trim();

  const citations = Array.from(verifiedMap.values());
  const retrievedCount = input.authorizedHits.length;
  const topScore = retrievedCount > 0 ? input.authorizedHits[0].retrieval.score : 0;

  let level: GroundedConfidence['level'];
  let reason: string;
  let abstained = false;

  if (retrievedCount === 0) {
    level = 'insufficient';
    reason = 'No authorized evidence matched this query in the selected Knowledge Spaces.';
    abstained = input.behaviorMode !== 'hybrid_labeled';
  } else if (citations.length === 0) {
    level = 'insufficient';
    reason =
      strippedInvalid.size > 0
        ? 'Model returned unverified citation identifiers that were stripped; answer lacks validated citations.'
        : 'Answer did not cite any verifiable authorized evidence excerpts.';
  } else if (citations.length >= 2 || topScore >= 0.015) {
    level = 'supported';
    reason = `Verified against ${citations.length} authorized source excerpt${citations.length === 1 ? '' : 's'}.`;
  } else {
    level = 'limited';
    reason = `Supported by ${citations.length} authorized excerpt with modest retrieval relevance.`;
  }

  return {
    cleanedAnswer,
    citations,
    confidence: {
      level,
      reason,
      verifiedCitationCount: citations.length,
      retrievedHitCount: retrievedCount,
      strippedInvalidCitations: Array.from(strippedInvalid),
      abstained,
    },
  };
}
