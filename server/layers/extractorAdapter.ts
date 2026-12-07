import {evaluateContentQuality} from './edge.ts';
import {extractFromHtml, type LiteExtraction} from './lite.ts';
import {pythonServiceClient, type PythonServiceClient} from '../python/pythonClient.ts';
import {ConcurrencySemaphore} from '../reliability/resilience.ts';
import type {PolicyMode, QualityReport} from '../types.ts';

/**
 * Pure offline HTML extraction input.
 * Security invariant: adapters receive ONLY already-fetched, SSRF-validated,
 * DNS-pinned, redirect-checked, size-limited HTML from Node.js LITE/LIVE.
 */
export interface HtmlExtractorInput {
  html: string;
  finalUrl: string;
  contentType: string;
  selectors?: Record<string, string>;
  queryHint?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  /** Baseline native extraction whose DOM-level signals (SPA/challenge/JSON-LD/feeds) must be preserved. */
  baseline?: LiteExtraction;
}

export interface HtmlExtractorOutput {
  ok: boolean;
  extractionMethod: 'readability' | 'secondary_extractor';
  extraction?: LiteExtraction;
  publishedDate?: string | null;
  durationMs: number;
  error?: string;
  errorCode?:
    | 'unavailable'
    | 'concurrency_limit'
    | 'payload_too_large'
    | 'cancelled'
    | 'empty_output'
    | 'timeout'
    | 'auth_failed'
    | 'extraction_failed';
}

export interface HtmlExtractorAdapter {
  readonly name: string;
  isAvailable(): boolean;
  extract(input: HtmlExtractorInput): Promise<HtmlExtractorOutput>;
}

const DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024;
const GENERIC_TITLES = new Set(['', 'untitled page', 'untitled document', 'empty response', 'extracted document', 'extracted article']);

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function countSentences(text: string): number {
  const matches = text.match(/[^.!?]+[.!?]+(\s|$)/g);
  return matches ? matches.length : text.trim().length > 40 ? 1 : 0;
}

function isGenericTitle(title: string | null | undefined): boolean {
  return GENERIC_TITLES.has((title || '').trim().toLowerCase());
}

/**
 * Build a normalized LiteExtraction matching the exact public structuredJson contract
 * and scoring metrics of native extractFromHtml(), without leaking internal worker metadata.
 */
export function normalizeCandidateExtraction(params: {
  rawMarkdown: string;
  title: string;
  description: string;
  author: string | null;
  canonicalUrl: string | null;
  language: string | null;
  publishedDate?: string | null;
  finalUrl: string;
  rawHtmlBytes: number;
  baseline?: LiteExtraction;
}): LiteExtraction {
  const {baseline, finalUrl, rawHtmlBytes} = params;
  const trimmedBody = params.rawMarkdown.trim();
  const resolvedTitle = !isGenericTitle(params.title)
    ? params.title.trim()
    : baseline && !isGenericTitle(baseline.title)
      ? baseline.title
      : 'Untitled Page';

  const resolvedDescription =
    params.description.trim() || (baseline?.description ? baseline.description.trim() : '');
  const resolvedAuthor = params.author?.trim() || baseline?.author || null;
  const resolvedCanonical = params.canonicalUrl?.trim() || baseline?.canonicalUrl || null;
  const resolvedLanguage = params.language?.trim() || baseline?.language || null;

  // Strip duplicate leading H1 if it exactly matches the resolved title before applying uniform framing
  const escapedTitle = resolvedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bodyWithoutDupH1 = trimmedBody
    .replace(new RegExp(`^#\\s+${escapedTitle}\\s*(?:\\n+|$)`, 'i'), '')
    .trim();
  const boundedBody = (bodyWithoutDupH1 || trimmedBody).slice(0, 6000);
  const plainWords = countWords(boundedBody);
  const sentenceCount = plainWords === 0 ? 0 : countSentences(boundedBody);
  const headingCount = plainWords === 0 ? 0 : (boundedBody.match(/^#{1,4}\s+/gm) || []).length + 1;
  const textBytes = Buffer.byteLength(boundedBody, 'utf8');
  const textToHtmlRatio = Number((textBytes / Math.max(1, rawHtmlBytes)).toFixed(4));

  const markdown =
    plainWords === 0
      ? ''
      : `# ${resolvedTitle}\n\n${resolvedDescription ? `> ${resolvedDescription}\n\n` : ''}${boundedBody}`.trim();

  const hasSpaMarkers = baseline?.hasSpaMarkers ?? false;
  const hasChallengeMarkers = baseline?.hasChallengeMarkers ?? false;
  const hasJsonLd = baseline?.hasJsonLd ?? false;
  const alternateFeedUrl = baseline?.alternateFeedUrl ?? null;
  const jsonLdType = baseline?.structuredJson?.jsonLdType;

  return {
    title: resolvedTitle,
    description: resolvedDescription,
    author: resolvedAuthor,
    canonicalUrl: resolvedCanonical,
    language: resolvedLanguage,
    markdown,
    structuredJson: {
      url: finalUrl,
      title: resolvedTitle,
      description: resolvedDescription || null,
      author: resolvedAuthor,
      canonicalUrl: resolvedCanonical,
      language: resolvedLanguage,
      wordCount: plainWords,
      estimatedTokens: Math.round(plainWords * 1.35),
      textToHtmlRatio,
      jsonLdDetected: hasJsonLd,
      ...(jsonLdType !== undefined ? {jsonLdType} : {}),
      rssFeedDetected: Boolean(alternateFeedUrl),
      alternateFeedUrl,
    },
    wordCount: plainWords,
    sentenceCount,
    headingCount,
    textToHtmlRatio,
    hasSpaMarkers,
    hasChallengeMarkers,
    hasJsonLd,
    alternateFeedUrl,
    isStructuredFeed: false,
    rawHtmlBytes,
    emptyResponse: plainWords === 0 && !hasSpaMarkers,
    extractionFallback: 'none',
  };
}

/**
 * Default native Node.js extractor (Mozilla Readability + Turndown over linkedom).
 */
export class NativeReadabilityAdapter implements HtmlExtractorAdapter {
  readonly name = 'readability';
  private readonly maxBytes: number;

  constructor(maxBytes = DEFAULT_MAX_HTML_BYTES) {
    this.maxBytes = maxBytes;
  }

  isAvailable(): boolean {
    return true;
  }

  async extract(input: HtmlExtractorInput): Promise<HtmlExtractorOutput> {
    const start = performance.now();
    const limit = input.maxBytes ?? this.maxBytes;
    const htmlBytes = Buffer.byteLength(input.html || '', 'utf8');
    if (htmlBytes > limit) {
      return {
        ok: false,
        extractionMethod: 'readability',
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        errorCode: 'payload_too_large',
        error: `HTML payload (${htmlBytes} bytes) exceeds limit of ${limit} bytes.`,
      };
    }

    const extraction = extractFromHtml(input.html, input.finalUrl);
    const durationMs = Math.max(1, Math.round(performance.now() - start));
    if (extraction.emptyResponse || extraction.wordCount === 0) {
      return {
        ok: false,
        extractionMethod: 'readability',
        extraction,
        durationMs,
        errorCode: 'empty_output',
        error: 'No extractable text found in HTML.',
      };
    }

    return {
      ok: true,
      extractionMethod: 'readability',
      extraction,
      durationMs,
    };
  }
}

export interface RescueAdapterOptions {
  timeoutMs?: number;
  maxConcurrency?: number;
  maxBytes?: number;
}

/**
 * Optional secondary HTML extraction adapter delegating pure offline HTML parsing
 * to the authenticated Trafilatura engine via POST /v1/extract-html.
 * Never performs outbound URL fetches, DNS resolution, or redirect following.
 */
export class TrafilaturaRescueAdapter implements HtmlExtractorAdapter {
  readonly name = 'trafilatura';
  private readonly client: PythonServiceClient;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(
    client: PythonServiceClient = pythonServiceClient,
    options: RescueAdapterOptions = {}
  ) {
    this.client = client;
    this.semaphore = new ConcurrencySemaphore(Math.max(1, options.maxConcurrency ?? 4));
    this.timeoutMs = Math.max(300, options.timeoutMs ?? 2500);
    this.maxBytes = Math.max(64 * 1024, options.maxBytes ?? DEFAULT_MAX_HTML_BYTES);
  }

  isAvailable(): boolean {
    return this.client.isConfiguredAndEnabled();
  }

  getActiveCount(): number {
    return this.semaphore.getActiveCount();
  }

  async extract(input: HtmlExtractorInput): Promise<HtmlExtractorOutput> {
    const start = performance.now();

    if (!this.isAvailable()) {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: 0,
        errorCode: 'unavailable',
        error: 'Secondary extraction adapter is disabled or unconfigured.',
      };
    }

    if (input.signal?.aborted) {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: 0,
        errorCode: 'cancelled',
        error: 'Request cancelled prior to extraction rescue.',
      };
    }

    const limit = input.maxBytes ?? this.maxBytes;
    const htmlBytes = Buffer.byteLength(input.html || '', 'utf8');
    if (htmlBytes === 0) {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: 0,
        errorCode: 'empty_output',
        error: 'Empty HTML payload.',
      };
    }
    if (htmlBytes > limit) {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: 0,
        errorCode: 'payload_too_large',
        error: `HTML payload exceeds limit of ${limit} bytes.`,
      };
    }

    // Fail fast without queueing so secondary rescue never introduces unbounded memory/latency buildup.
    if (!this.semaphore.tryAcquire()) {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: 0,
        errorCode: 'concurrency_limit',
        error: 'Secondary extraction concurrency capacity reached.',
      };
    }

    try {
      const effectiveTimeout = Math.min(this.timeoutMs, input.timeoutMs ?? this.timeoutMs);
      const res = await this.client.extractHtml(input.html, input.finalUrl, {
        engine: 'trafilatura',
        outputFormat: 'markdown',
        timeoutMs: effectiveTimeout,
        maxBytes: limit,
        signal: input.signal,
      });

      const durationMs = Math.max(1, Math.round(performance.now() - start));

      if (!res) {
        const status = this.client.getStatus();
        const errMsg = status.lastError || '';
        const isTimeout = /timeout|abort/i.test(errMsg);
        const isAuth = status.lastFailureKind === 'auth_unconfigured' || /\bHTTP 401\b|\bHTTP 403\b/.test(errMsg);
        return {
          ok: false,
          extractionMethod: 'secondary_extractor',
          durationMs,
          errorCode: input.signal?.aborted
            ? 'cancelled'
            : status.lastFailureKind === 'payload_too_large'
              ? 'payload_too_large'
              : isAuth
                ? 'auth_failed'
                : isTimeout
                  ? 'timeout'
                  : status.lastFailureKind === 'unavailable' || status.lastFailureKind === 'identity_mismatch'
                    ? 'unavailable'
                    : 'extraction_failed',
          error: 'Secondary extraction unavailable; retained primary extraction.',
        };
      }

      if (!res.success || !res.content.trim()) {
        return {
          ok: false,
          extractionMethod: 'secondary_extractor',
          durationMs,
          errorCode: 'empty_output',
          error: res.error || 'Secondary extractor produced no usable content.',
        };
      }

      const publishedDate = typeof res.metadata.date === 'string' && res.metadata.date.trim()
        ? res.metadata.date.trim()
        : null;

      const normalized = normalizeCandidateExtraction({
        rawMarkdown: res.content,
        title: res.title,
        description: typeof res.metadata.description === 'string' ? res.metadata.description : '',
        author: typeof res.metadata.author === 'string' ? res.metadata.author : null,
        canonicalUrl: typeof res.metadata.canonical_url === 'string' ? res.metadata.canonical_url : null,
        language: typeof res.metadata.language === 'string' ? res.metadata.language : null,
        publishedDate,
        finalUrl: input.finalUrl,
        rawHtmlBytes: htmlBytes,
        baseline: input.baseline,
      });

      if (normalized.wordCount === 0 || normalized.emptyResponse) {
        return {
          ok: false,
          extractionMethod: 'secondary_extractor',
          durationMs,
          errorCode: 'empty_output',
          error: 'Secondary extractor produced zero words after normalization.',
        };
      }

      return {
        ok: true,
        extractionMethod: 'secondary_extractor',
        extraction: normalized,
        publishedDate,
        durationMs,
      };
    } catch {
      return {
        ok: false,
        extractionMethod: 'secondary_extractor',
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        errorCode: input.signal?.aborted ? 'cancelled' : 'extraction_failed',
        error: 'Secondary extraction failed safely; retained primary extraction.',
      };
    } finally {
      this.semaphore.release();
    }
  }
}

export interface RescueEligibilityResult {
  shouldRescue: boolean;
  reason: string;
}

/**
 * Determine whether a native LITE extraction is borderline/weak enough to justify
 * an optional offline secondary extraction rescue call.
 * High-quality native extractions, empty responses, challenges, and structured feeds are skipped.
 */
export function shouldAttemptExtractionRescue(params: {
  extraction: LiteExtraction;
  quality: QualityReport;
  httpStatus: number;
  contentType: string;
  rawHtmlBytes: number;
  policy: PolicyMode;
}): RescueEligibilityResult {
  const {extraction, quality, httpStatus, contentType, rawHtmlBytes, policy} = params;

  if (httpStatus < 200 || httpStatus >= 300) {
    return {shouldRescue: false, reason: 'Non-2xx HTTP status.'};
  }
  if (extraction.isStructuredFeed) {
    return {shouldRescue: false, reason: 'Structured JSON/RSS/Atom payload.'};
  }
  if (contentType && !contentType.includes('html')) {
    return {shouldRescue: false, reason: 'Non-HTML content type.'};
  }
  if (rawHtmlBytes < 80 || (extraction.emptyResponse && rawHtmlBytes < 256)) {
    return {shouldRescue: false, reason: 'Empty or trivially small response body.'};
  }
  if (extraction.hasChallengeMarkers) {
    return {shouldRescue: false, reason: 'Challenge or access-restriction markers detected.'};
  }
  if (extraction.hasSpaMarkers && extraction.wordCount < 15 && rawHtmlBytes < 16_384) {
    return {shouldRescue: false, reason: 'Minimal client-side SPA hydration shell requires browser rendering.'};
  }
  if (policy === 'lowest_latency' && quality.sufficient) {
    return {shouldRescue: false, reason: 'Lowest-latency policy satisfied by primary extraction.'};
  }

  // Condition 1: Readability fell back to raw flat body text on a substantive HTML page (likely nav/boilerplate heavy).
  if (extraction.extractionFallback === 'body_text' && rawHtmlBytes >= 1500 && quality.score < 88) {
    return {shouldRescue: true, reason: 'Primary extractor fell back to raw body text.'};
  }

  // Condition 2: Borderline quality score (30..69) — covers both standard borderline (45..69) and weak non-SPA parses.
  if (quality.score >= 30 && quality.score <= 69) {
    return {shouldRescue: true, reason: `Borderline primary quality score (${quality.score}/100).`};
  }

  // Condition 3: Very low text density inside a substantive HTML document.
  if (rawHtmlBytes >= 8_192 && extraction.textToHtmlRatio < 0.015 && quality.score < 85) {
    return {
      shouldRescue: true,
      reason: `Low text-to-HTML ratio (${(extraction.textToHtmlRatio * 100).toFixed(2)}%).`,
    };
  }

  // Condition 4: Weak / failed extraction on a non-empty, non-SPA HTML page (e.g. malformed markup).
  if (extraction.wordCount < 35 && rawHtmlBytes >= 1024 && !extraction.hasSpaMarkers) {
    return {
      shouldRescue: true,
      reason: `Sparse primary extraction (${extraction.wordCount} words from ${rawHtmlBytes} bytes).`,
    };
  }

  // Clearly successful primary extraction — skip secondary rescue.
  return {
    shouldRescue: false,
    reason: `Primary extraction strong (${quality.score}/100, ${extraction.wordCount} words).`,
  };
}

export interface ExtractionSelectionResult {
  selected: 'native' | 'candidate';
  extraction: LiteExtraction;
  quality: QualityReport;
  reason: string;
}

/**
 * Compare native Readability extraction and secondary candidate using the exact same
 * EDGE quality evaluator. Never allows empty/invalid output to replace usable content.
 */
export function selectBetterExtraction(params: {
  native: LiteExtraction;
  nativeQuality: QualityReport;
  candidate: LiteExtraction;
  httpStatus: number;
}): ExtractionSelectionResult {
  const {native, nativeQuality, candidate, httpStatus} = params;

  if (candidate.emptyResponse || candidate.wordCount === 0) {
    return {
      selected: 'native',
      extraction: native,
      quality: nativeQuality,
      reason: 'Secondary extraction returned empty content; retained primary extraction.',
    };
  }

  const candidateQuality = evaluateContentQuality(candidate, httpStatus);

  // Rule 1: Candidate crosses the EDGE sufficiency threshold when native did not (avoids unnecessary LIVE browser run).
  if (!nativeQuality.sufficient && candidateQuality.sufficient) {
    return {
      selected: 'candidate',
      extraction: candidate,
      quality: candidateQuality,
      reason: `Secondary extraction crossed quality gate (${nativeQuality.score} -> ${candidateQuality.score}/100).`,
    };
  }

  // Rule 2: Meaningful quality score improvement (+5 points or more).
  if (candidateQuality.score >= nativeQuality.score + 5) {
    return {
      selected: 'candidate',
      extraction: candidate,
      quality: candidateQuality,
      reason: `Secondary extraction improved quality (${nativeQuality.score} -> ${candidateQuality.score}/100).`,
    };
  }

  // Rule 3: Native Readability failed and dumped raw flat body text (nav/footer boilerplate),
  // whereas secondary extractor produced clean, sufficient, multi-sentence prose.
  if (
    native.extractionFallback === 'body_text' &&
    candidateQuality.sufficient &&
    candidate.wordCount >= 40 &&
    candidate.sentenceCount >= 2 &&
    candidateQuality.score >= nativeQuality.score - 6
  ) {
    return {
      selected: 'candidate',
      extraction: candidate,
      quality: candidateQuality,
      reason: `Secondary extraction replaced raw body-text fallback with structured content (${candidate.wordCount} words, ${candidateQuality.score}/100).`,
    };
  }

  // Rule 4: Modest score gain (+1..+4) backed by clearly richer content or title recovery.
  const nativeHadGenericTitle = isGenericTitle(native.title);
  const candidateHasRealTitle = !isGenericTitle(candidate.title);
  if (
    candidateQuality.score > nativeQuality.score &&
    (candidate.wordCount >= Math.round(native.wordCount * 1.25) || (nativeHadGenericTitle && candidateHasRealTitle))
  ) {
    return {
      selected: 'candidate',
      extraction: candidate,
      quality: candidateQuality,
      reason: `Secondary extraction recovered richer content/title (${nativeQuality.score} -> ${candidateQuality.score}/100).`,
    };
  }

  // Rule 5: Equal score when native dropped significantly fewer words than candidate (e.g. clipped main body).
  if (
    candidateQuality.score === nativeQuality.score &&
    native.wordCount < 120 &&
    candidate.wordCount >= Math.max(native.wordCount + 40, Math.round(native.wordCount * 1.5))
  ) {
    return {
      selected: 'candidate',
      extraction: candidate,
      quality: candidateQuality,
      reason: `Secondary extraction recovered additional main content (${native.wordCount} -> ${candidate.wordCount} words).`,
    };
  }

  return {
    selected: 'native',
    extraction: native,
    quality: nativeQuality,
    reason: `Primary extraction retained (${nativeQuality.score}/100 vs ${candidateQuality.score}/100).`,
  };
}
