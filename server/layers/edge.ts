import type {PolicyMode, QualityReport} from '../types.ts';
import type {LiteExtraction} from './lite.ts';

export function evaluateContentQuality(
  extraction: LiteExtraction,
  httpStatus: number
): QualityReport {
  const reasons: string[] = [];

  if (httpStatus >= 400) {
    reasons.push(`Origin responded with HTTP ${httpStatus}.`);
    return {
      score: Math.max(0, 20 - (httpStatus === 403 || httpStatus === 429 ? 10 : 0)),
      wordCount: extraction.wordCount,
      sentenceCount: extraction.sentenceCount,
      headingCount: extraction.headingCount,
      textToHtmlRatio: extraction.textToHtmlRatio,
      hasSpaMarkers: extraction.hasSpaMarkers,
      hasChallengeMarkers: extraction.hasChallengeMarkers || httpStatus === 403 || httpStatus === 429,
      hasAlternateFeed: Boolean(extraction.alternateFeedUrl),
      alternateFeedUrl: extraction.alternateFeedUrl,
      sufficient: false,
      reasons,
    };
  }

  if (extraction.isStructuredFeed) {
    const score = extraction.wordCount >= 10 ? 96 : 78;
    reasons.push('Native structured JSON/RSS/Atom payload parsed directly.');
    return {
      score,
      wordCount: extraction.wordCount,
      sentenceCount: extraction.sentenceCount,
      headingCount: extraction.headingCount,
      textToHtmlRatio: extraction.textToHtmlRatio,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasAlternateFeed: false,
      alternateFeedUrl: null,
      sufficient: true,
      reasons,
    };
  }

  let score = 0;

  // Word volume contribution (up to 45 points)
  if (extraction.wordCount >= 250) {
    score += 45;
  } else if (extraction.wordCount >= 80) {
    score += 34;
  } else if (extraction.wordCount >= 35) {
    score += 22;
  } else if (extraction.wordCount >= 12) {
    score += 10;
  } else {
    reasons.push(`Extracted only ${extraction.wordCount} readable words.`);
  }

  // Sentence structure contribution (up to 20 points)
  if (extraction.sentenceCount >= 5) {
    score += 20;
  } else if (extraction.sentenceCount >= 2) {
    score += 12;
  } else if (extraction.sentenceCount >= 1) {
    score += 6;
  }

  // Title + headings + metadata contribution (up to 20 points)
  if (extraction.title && extraction.title !== 'Untitled Page') {
    score += 10;
  }
  if (extraction.headingCount >= 2 || extraction.description.length > 20 || extraction.hasJsonLd) {
    score += 10;
  }

  // Text density contribution (up to 15 points)
  if (extraction.textToHtmlRatio >= 0.08) {
    score += 15;
  } else if (extraction.textToHtmlRatio >= 0.02) {
    score += 9;
  } else if (extraction.textToHtmlRatio > 0) {
    score += 4;
  }

  // Penalties for hydration shell or challenge pages
  if (extraction.hasSpaMarkers && extraction.wordCount < 60) {
    score = Math.max(0, score - 28);
    reasons.push('Client-side SPA hydration markers detected with sparse static text.');
  }

  if (extraction.hasChallengeMarkers) {
    score = Math.min(score, 22);
    reasons.push('Access challenge or JavaScript gate detected in response.');
  }

  score = Math.min(100, Math.max(0, score));
  const sufficient = score >= 52 && !extraction.hasChallengeMarkers && !(extraction.hasSpaMarkers && extraction.wordCount < 35);

  if (sufficient && reasons.length === 0) {
    reasons.push(
      `Semantic extraction scored ${score}/100 (${extraction.wordCount} words, ${Math.round(extraction.textToHtmlRatio * 100)}% signal ratio).`
    );
  }

  return {
    score,
    wordCount: extraction.wordCount,
    sentenceCount: extraction.sentenceCount,
    headingCount: extraction.headingCount,
    textToHtmlRatio: extraction.textToHtmlRatio,
    hasSpaMarkers: extraction.hasSpaMarkers,
    hasChallengeMarkers: extraction.hasChallengeMarkers,
    hasAlternateFeed: Boolean(extraction.alternateFeedUrl),
    alternateFeedUrl: extraction.alternateFeedUrl,
    sufficient,
    reasons,
  };
}

export interface EscalationDecision {
  shouldTryFeedUpgrade: boolean;
  shouldEscalateToLive: boolean;
  reason: string;
}

export function decideEdgeAction(
  quality: QualityReport,
  httpStatus: number,
  policy: PolicyMode,
  allowBrowserOverride?: boolean,
  liveAvailable = true
): EscalationDecision {
  // Never bypass CAPTCHAs, login walls, or explicit 401/403/451 access restrictions
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 451 || quality.hasChallengeMarkers) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: 'Access restriction or challenge marker detected; OriginZero respects origin access controls without automated bypass.',
    };
  }

  const browserAllowed =
    allowBrowserOverride !== undefined ? allowBrowserOverride : policy !== 'lowest_cost';

  // Opportunistic feed discovery when HTML is sparse/noisy and an alternate RSS/Atom feed is advertised
  const shouldTryFeedUpgrade =
    Boolean(quality.hasAlternateFeed && quality.alternateFeedUrl) &&
    quality.score < 68 &&
    policy !== 'lowest_latency';

  if (quality.sufficient) {
    return {
      shouldTryFeedUpgrade,
      shouldEscalateToLive: false,
      reason: `EDGE quality gate passed (${quality.score}/100); browser execution avoided.`,
    };
  }

  if (!browserAllowed) {
    return {
      shouldTryFeedUpgrade,
      shouldEscalateToLive: false,
      reason: `Content quality was low (${quality.score}/100), but browser escalation is disabled by policy (${policy}).`,
    };
  }

  if (!liveAvailable) {
    return {
      shouldTryFeedUpgrade,
      shouldEscalateToLive: false,
      reason: `Content quality was low (${quality.score}/100), and LIVE browser service is disabled or unavailable in this environment; keeping GHOST/LITE operational without simulating browser execution.`,
    };
  }

  return {
    shouldTryFeedUpgrade,
    shouldEscalateToLive: true,
    reason:
      quality.reasons[0] ||
      `LITE quality (${quality.score}/100) below threshold (52/100); escalating to controlled LIVE browser rendering.`,
  };
}
