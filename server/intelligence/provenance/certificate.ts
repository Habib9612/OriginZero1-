/**
 * OriginZero Phase 6 — Provenance Certificates (`server/intelligence/provenance/certificate.ts`).
 * Assembles and cryptographically signs retrieval provenance certificates with HMAC-SHA256.
 */
import crypto from 'node:crypto';
import type {RetrievalResult} from '../../types.ts';

export interface ProvenanceCertificatePayload {
  schemaVersion: number;
  requestId: string;
  url: string;
  finalUrl: string;
  retrievedAt: string;
  selectedLayer: string;
  qualityScore: number;
  contentSha256: string;
  markdownSha256: string;
  httpStatus: number;
  stepsCount: number;
  reflexHit?: boolean;
  watchDeltaId?: string | null;
}

export interface SignedProvenanceCertificate {
  certificate: ProvenanceCertificatePayload;
  signature: string;
  algorithm: 'hmac-sha256';
}

function getSigningSecret(secretOverride?: string): string {
  if (secretOverride && secretOverride.trim()) return secretOverride.trim();
  const envSecret = process.env.ORIGINZERO_API_SECRET || process.env.ORIGINZERO_SESSION_SECRET;
  if (envSecret && envSecret.trim()) return envSecret.trim();
  return 'originzero_fallback_hmac_secret_key_2026';
}

export function generateProvenanceCertificate(
  result: RetrievalResult,
  options: {
    secret?: string;
    reflexHit?: boolean;
    watchDeltaId?: string | null;
    retrievedAt?: string;
  } = {}
): SignedProvenanceCertificate {
  const retrievedAt = options.retrievedAt ?? new Date().toISOString();
  const markdownSha256 = crypto.createHash('sha256').update(result.markdown || '', 'utf8').digest('hex');

  const certificate: ProvenanceCertificatePayload = {
    schemaVersion: 1,
    requestId: result.requestId,
    url: result.url,
    finalUrl: result.url,
    retrievedAt,
    selectedLayer: result.selectedLayer,
    qualityScore: result.qualityScore,
    contentSha256: result.contentHash || markdownSha256,
    markdownSha256,
    httpStatus: result.httpStatus,
    stepsCount: result.steps?.length ?? 0,
    reflexHit: options.reflexHit,
    watchDeltaId: options.watchDeltaId ?? null,
  };

  const canonicalJson = JSON.stringify(certificate, Object.keys(certificate).sort());
  const secret = getSigningSecret(options.secret);
  const signature = crypto.createHmac('sha256', secret).update(canonicalJson, 'utf8').digest('hex');

  return {
    certificate,
    signature,
    algorithm: 'hmac-sha256',
  };
}

export function verifyProvenanceCertificate(
  certificate: ProvenanceCertificatePayload,
  signature: string,
  options: {secret?: string} = {}
): boolean {
  try {
    const canonicalJson = JSON.stringify(certificate, Object.keys(certificate).sort());
    const secret = getSigningSecret(options.secret);
    const expectedSig = crypto.createHmac('sha256', secret).update(canonicalJson, 'utf8').digest('hex');

    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    const actualBuf = Buffer.from(signature || '', 'utf8');

    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}
