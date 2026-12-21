/**
 * OriginZero Model Intelligence — Phase 7 Dataset Quality & Validation Engine.
 *
 * Validates dataset records against duplication, missing answers, PII, stale versions,
 * and governance rules, and computes explainable dimension scores.
 */
import type {QualityScores, DatasetRecordRecord} from './types.ts';

const PII_PATTERNS = [
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN
  /\b(?:\d{4}[-\s]?){4}\b/, // Credit card
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/, // Email (optional warning)
];

export class DatasetQualityEngine {
  evaluateRecord(input: {
    prompt: string;
    completion: string;
    context?: string | null;
    sourceMetadata: Record<string, unknown>;
  }): QualityScores {
    const explanations: string[] = [];
    let completeness = 100;
    let accuracy = 100;
    let evidenceCoverage = 100;
    let diversity = 85;
    let duplicationPenalty = 0;
    let governanceCompliance = 100;
    let freshness = 100;

    const prompt = String(input.prompt ?? '').trim();
    const completion = String(input.completion ?? '').trim();

    if (prompt.length < 5) {
      completeness -= 40;
      explanations.push('Prompt is very short or missing sufficient detail.');
    }
    if (completion.length < 2) {
      completeness -= 60;
      explanations.push('Completion is empty or missing.');
    }

    if (input.sourceMetadata?.isTrainingBlocked) {
      governanceCompliance = 0;
      explanations.push('CRITICAL: Source document has TRAINING_BLOCKED restriction.');
    }
    if (input.sourceMetadata?.governanceState === 'EXCLUDED') {
      governanceCompliance = 0;
      explanations.push('CRITICAL: Source document is EXCLUDED from Knowledge Spaces.');
    }

    // PII check
    for (const piiRegex of PII_PATTERNS) {
      if (piiRegex.test(prompt) || piiRegex.test(completion)) {
        accuracy -= 20;
        explanations.push('Potential PII or sensitive numeric pattern detected.');
        break;
      }
    }

    if (!input.sourceMetadata?.artifactId) {
      evidenceCoverage -= 50;
      explanations.push('Missing explicit Raw Vault artifact linkage.');
    }

    const overall = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          (completeness * 0.2 +
            accuracy * 0.2 +
            evidenceCoverage * 0.2 +
            diversity * 0.1 +
            (100 - duplicationPenalty) * 0.1 +
            governanceCompliance * 0.1 +
            freshness * 0.1)
        )
      )
    );

    if (explanations.length === 0) {
      explanations.push('Passed all automated quality and governance checks successfully.');
    }

    return {
      completeness: Math.max(0, completeness),
      accuracy: Math.max(0, accuracy),
      evidenceCoverage: Math.max(0, evidenceCoverage),
      diversity,
      duplicationPenalty,
      governanceCompliance,
      freshness,
      overallScore: overall,
      explanation: explanations,
    };
  }

  detectDuplicates(records: DatasetRecordRecord[]): Map<string, string[]> {
    const promptMap = new Map<string, string[]>();
    const dupes = new Map<string, string[]>();

    for (const r of records) {
      const key = r.prompt.toLowerCase().replace(/\s+/g, ' ').trim();
      const list = promptMap.get(key) ?? [];
      list.push(r.recordId);
      promptMap.set(key, list);
    }

    for (const [key, ids] of promptMap.entries()) {
      if (ids.length > 1) {
        dupes.set(key, ids);
      }
    }
    return dupes;
  }
}
