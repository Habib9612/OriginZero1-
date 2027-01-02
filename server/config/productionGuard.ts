/**
 * Enforce explicit secrets in production:
 * - When ORIGINZERO_REQUIRE_SESSION_SECRET=true: requires valid ORIGINZERO_SESSION_SECRET.
 * - When ORIGINZERO_PRODUCTION_STRICT=true: requires explicit valid session secret,
 *   API signing secret, admin key, and model credential encryption key.
 */
import {ConfigurationError} from './errors.ts';

export function assertProductionSessionSecret(
  isProduction: boolean,
  hasValidSessionSecret: boolean,
  requireExplicit = false
): void {
  if (isProduction && requireExplicit && !hasValidSessionSecret) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_SESSION_SECRET must be set and at least 16 characters when ORIGINZERO_REQUIRE_SESSION_SECRET=true.'
    );
  }
}

export function isValidEncryptionKeyMaterial(raw: string | undefined): boolean {
  const trimmed = raw?.trim() || '';
  if (!trimmed) return false;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return true;
  try {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length >= 32 && trimmed.length >= 43) return true;
  } catch {
    // fallback to raw length check
  }
  return Buffer.byteLength(trimmed, 'utf8') >= 16;
}

export function assertProductionStrictConfig(input: {
  isProduction: boolean;
  strictMode: boolean;
  hasValidSessionSecret: boolean;
  hasValidApiSecret: boolean;
  adminKey: string | null;
  modelEncryptionKey: string | undefined;
}): void {
  if (!input.isProduction) return;
  const rawEnc = input.modelEncryptionKey?.trim();
  if (rawEnc && !isValidEncryptionKeyMaterial(rawEnc)) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_MODEL_ENCRYPTION_KEY is invalid or too short (minimum 16 bytes or 32-byte base64/hex key).'
    );
  }
  if (!input.strictMode) return;

  const missing: string[] = [];
  if (!input.hasValidSessionSecret) missing.push('ORIGINZERO_SESSION_SECRET (>= 16 chars)');
  if (!input.hasValidApiSecret) missing.push('ORIGINZERO_API_SECRET (>= 16 chars)');
  if (!input.adminKey || input.adminKey.trim().length < 16) missing.push('ORIGINZERO_ADMIN_KEY (>= 16 chars)');
  if (!isValidEncryptionKeyMaterial(rawEnc)) {
    missing.push('ORIGINZERO_MODEL_ENCRYPTION_KEY (32-byte base64/hex or >= 16 chars)');
  }
  if (missing.length > 0) {
    throw new ConfigurationError(
      `Production strict startup failed: missing or invalid ${missing.join(', ')}.`
    );
  }
}
