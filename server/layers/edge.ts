import type {PolicyMode, QualityReport} from '../types.ts';
import type {LiteExtraction} from './lite.ts';

export function evaluateContentQuality(
  extraction: LiteExtraction,
  httpStatus: number
): QualityReport {
  const reasons: string[] = [];

  if (httpStatus >= 400) {
    const isRestricted = httpStatus === 401 || httpStatus === 403 || httpStatus === 451;
    const isRateLimited = httpStatus === 429;
    reasons.push(
      isRestricted
        ? `Origin restricted access with HTTP ${httpStatus}.`
        : isRateLimited
          ? `Origin rate-limited request with HTTP 429.`
          : `Origin responded with HTTP ${httpStatus}.`
    );
    return {
      score: Math.max(0, 20 - (isRestricted || isRateLimited ? 10 : 0)),
      wordCount: extraction.wordCount,
      sentenceCount: extraction.sentenceCount,
      headingCount: extraction.headingCount,
      textToHtmlRatio: extraction.textToHtmlRatio,
      hasSpaMarkers: extraction.hasSpaMarkers,
      hasChallengeMarkers: extraction.hasChallengeMarkers || isRestricted,
      hasAlternateFeed: Boolean(extraction.alternateFeedUrl),
      alternateFeedUrl: extraction.alternateFeedUrl,
      sufficient: false,
      reasons,
    };
  }

  if (extraction.emptyResponse && !extraction.isStructuredFeed) {
    reasons.push('Origin returned an empty HTML response body.');
    return {
      score: 0,
      wordCount: 0,
      sentenceCount: 0,
      headingCount: 0,
      textToHtmlRatio: 0,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasAlternateFeed: false,
      alternateFeedUrl: null,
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
  if (extraction.title && extraction.title !== 'Untitled Page' && extraction.title !== 'Empty Response') {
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

  // Detect sparse/truncated extraction inside very large HTML payloads (>100 KB yielding <55 words)
  if (
    extraction.rawHtmlBytes !== undefined &&
    extraction.rawHtmlBytes >= 100_000 &&
    extraction.wordCount < 55 &&
    extraction.textToHtmlRatio < 0.005
  ) {
    score = Math.min(score, 44);
    reasons.push(
      `Sparse extraction (${extraction.wordCount} words from ${Math.round(extraction.rawHtmlBytes / 1024)} KB HTML; possible truncated or script-rendered document).`
    );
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

function isFeedOrSitemapUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    return (
      pathname.endsWith('.xml') ||
      pathname.endsWith('.rss') ||
      pathname.endsWith('.atom') ||
      pathname.includes('sitemap')
    );
  } catch {
    return false;
  }
}

export function decideEdgeAction(
  quality: QualityReport,
  httpStatus: number,
  policy: PolicyMode,
  allowBrowserOverride?: boolean,
  liveAvailable = true,
  requestedUrl?: string
): EscalationDecision {
  // Never bypass CAPTCHAs, login walls, or explicit 401/403/451 access restrictions
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 451 || quality.hasChallengeMarkers) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: 'Access restriction or challenge marker detected; OriginZero respects origin access controls without automated bypass.',
    };
  }

  // Never escalate rate-limited responses (HTTP 429) to browser or alternate feed
  if (httpStatus === 429) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: 'Origin rate-limited the request (HTTP 429); skipping browser escalation and feed upgrade.',
    };
  }

  // Never escalate missing resources (404/410) to browser or hijack them with an unrelated RSS/Atom feed
  if (httpStatus === 404 || httpStatus === 410) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: `Origin returned HTTP ${httpStatus} (not found/gone); skipping browser escalation and alternate feed upgrade.`,
    };
  }

  // Never escalate any other HTTP 4xx/5xx error page to LIVE or feed upgrade
  if (httpStatus >= 500) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: `Origin returned upstream server failure (HTTP ${httpStatus}); skipping browser escalation and feed upgrade.`,
    };
  }

  if (httpStatus >= 400) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: `Origin returned HTTP ${httpStatus}; skipping browser escalation and alternate feed upgrade.`,
    };
  }

  // Never spin up a headless browser on a literal empty response body (no DOM or scripts to execute)
  if (quality.wordCount === 0 && quality.reasons.some((r) => r.includes('empty HTML response body'))) {
    return {
      shouldTryFeedUpgrade: false,
      shouldEscalateToLive: false,
      reason: 'Origin returned an empty HTML response body with no scripts to execute; skipping browser escalation.',
    };
  }

  const browserAllowed =
    allowBrowserOverride !== undefined ? allowBrowserOverride : policy !== 'lowest_cost';

  // Opportunistic feed discovery when HTML is sparse/noisy and an alternate RSS/Atom feed is advertised
  // Never replace an explicit XML/sitemap/feed request with an unrelated alternate feed.
  const shouldTryFeedUpgrade =
    Boolean(quality.hasAlternateFeed && quality.alternateFeedUrl) &&
    !isFeedOrSitemapUrl(requestedUrl) &&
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
