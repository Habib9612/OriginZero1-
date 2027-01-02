/**
 * OriginZero Model Intelligence — AES-256-GCM Credential Vault.
 *
 * Security guarantees:
 *  - Authenticated encryption (AES-256-GCM) with unique 12-byte random IVs.
 *  - Additional Authenticated Data (AAD) binds ciphertext to `(tenantId, provider)`
 *    preventing cross-tenant or cross-provider ciphertext transplantation.
 *  - Master key loaded strictly from environment (`ORIGINZERO_MODEL_ENCRYPTION_KEY`)
 *    or explicit constructor injection (for tests).
 *  - Fails closed when encryption configuration is missing or weak — NEVER falls
 *    back to plaintext storage.
 */
import crypto from 'node:crypto';
import {ModelGatewayError, type ProviderId} from './types.ts';

export interface EncryptedSecretPayload {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: number;
  keyId: string;
  maskedPreview: string;
}

export interface CredentialVaultOptions {
  masterKey?: string;
  keyId?: string;
  keyVersion?: number;
  previousMasterKey?: string;
  previousKeyId?: string;
}

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const MIN_PASSPHRASE_LENGTH = 16;
const ENVELOPE_PREFIX = 'v2:';

export function normalizeKeyId(raw?: string | null, fallback = 'v1'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

export function encodeVersionedCiphertext(keyId: string, rawCiphertextB64: string): string {
  const kid = normalizeKeyId(keyId, 'v1');
  return `${ENVELOPE_PREFIX}${kid}:${rawCiphertextB64}`;
}

export function parseVersionedCiphertext(ciphertextB64: string): {
  keyId: string | null;
  rawCiphertextB64: string;
  versioned: boolean;
} {
  if (typeof ciphertextB64 === 'string' && ciphertextB64.startsWith(ENVELOPE_PREFIX)) {
    const rest = ciphertextB64.slice(ENVELOPE_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep > 0 && sep < rest.length - 1) {
      return {
        keyId: rest.slice(0, sep),
        rawCiphertextB64: rest.slice(sep + 1),
        versioned: true,
      };
    }
  }
  return {
    keyId: null,
    rawCiphertextB64: ciphertextB64,
    versioned: false,
  };
}

function parseMasterKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ModelGatewayError(
      'Model credential encryption key (ORIGINZERO_MODEL_ENCRYPTION_KEY) is not configured.',
      503,
      'ENCRYPTION_KEY_MISSING'
    );
  }

  // 1. Exact 32-byte hex key (64 hex chars)
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  // 2. Exact 32-byte base64 key
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === KEY_LENGTH) {
      return decoded;
    }
  }

  // 3. Strong passphrase derived deterministically with HKDF-SHA256
  if (trimmed.length < MIN_PASSPHRASE_LENGTH) {
    throw new ModelGatewayError(
      'Model credential encryption key must be a 32-byte hex/base64 key or a passphrase of at least 16 characters.',
      503,
      'ENCRYPTION_KEY_INVALID'
    );
  }

  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(trimmed, 'utf8'),
      Buffer.from('originzero-byom-credential-vault-v1', 'utf8'),
      Buffer.from('aes-256-gcm-master-key', 'utf8'),
      KEY_LENGTH
    )
  );
}

export function maskApiKey(secret: string): string {
  const clean = secret.trim();
  if (clean.length === 0) return '••••';
  if (clean.length <= 8) return `${clean.slice(0, 1)}••••${clean.slice(-1)}`;
  const prefix = clean.startsWith('sk-')
    ? clean.slice(0, 6)
    : clean.startsWith('AIza')
      ? clean.slice(0, 6)
      : clean.slice(0, 4);
  return `${prefix}••••${clean.slice(-4)}`;
}

export function sanitizeSecretFromMessage(message: string, secrets: Array<string | null | undefined> = []): string {
  let out = String(message ?? '');
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  out = out
    .replace(/(sk-[a-zA-Z0-9_-]{8,})/g, '[REDACTED]')
    .replace(/(AIza[a-zA-Z0-9_-]{12,})/g, '[REDACTED]')
    .replace(/(hf_[a-zA-Z0-9]{10,})/g, '[REDACTED]')
    .replace(/(re_[a-zA-Z0-9_]{10,})/g, '[REDACTED]')
    .replace(/(whsec_[a-zA-Z0-9]{10,})/g, '[REDACTED]')
    .replace(/(oz_admin_[a-zA-Z0-9_-]{10,})/g, '[REDACTED]')
    .replace(/(oz_py_[a-zA-Z0-9_-]{10,})/g, '[REDACTED]')
    .replace(/(oz_br_[a-zA-Z0-9_-]{10,})/g, '[REDACTED]')
    .replace(/(oz_[a-zA-Z0-9_-]{24,})/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
  return out;
}

export class CredentialVault {
  private readonly explicitKeyRaw?: string;
  private readonly explicitKeyId?: string;
  private readonly explicitPreviousKeyRaw?: string;
  private readonly explicitPreviousKeyId?: string;
  private readonly keyVersion: number;

  constructor(options: CredentialVaultOptions = {}) {
    this.explicitKeyRaw = options.masterKey;
    this.explicitKeyId = options.keyId;
    this.explicitPreviousKeyRaw = options.previousMasterKey;
    this.explicitPreviousKeyId = options.previousKeyId;
    const envVersion = Number(process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY_VERSION ?? 1);
    const resolvedVersion = options.keyVersion ?? (Number.isFinite(envVersion) && envVersion >= 1 ? envVersion : 1);
    this.keyVersion = Math.max(1, Math.trunc(resolvedVersion));
  }

  getActiveKeyId(): string {
    return normalizeKeyId(this.explicitKeyId ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY_ID, `v${this.keyVersion}`);
  }

  getPreviousKeyId(): string | null {
    const rawPrev = (this.explicitPreviousKeyRaw ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY ?? '').trim();
    if (!rawPrev) return null;
    return normalizeKeyId(
      this.explicitPreviousKeyId ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID,
      'prev'
    );
  }

  getActiveKeyVersion(): number {
    return this.keyVersion;
  }

  isConfigured(): boolean {
    try {
      this.resolvePrimaryKey();
      return true;
    } catch {
      return false;
    }
  }

  needsReencryption(ciphertextB64: string): boolean {
    const parsed = parseVersionedCiphertext(ciphertextB64);
    if (!parsed.versioned) return true;
    return parsed.keyId !== this.getActiveKeyId();
  }

  private resolvePrimaryKey(): Buffer {
    const raw = this.explicitKeyRaw ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY ?? '';
    return parseMasterKey(raw);
  }

  private resolveDecryptionCandidates(envelopeKeyId: string | null): Array<{keyId: string; key: Buffer}> {
    const primary = {
      keyId: this.getActiveKeyId(),
      key: this.resolvePrimaryKey(),
    };
    const candidates: Array<{keyId: string; key: Buffer}> = [primary];

    const rawPrev = (this.explicitPreviousKeyRaw ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY ?? '').trim();
    if (rawPrev) {
      const prevId = this.getPreviousKeyId() ?? 'prev';
      const prevKey = parseMasterKey(rawPrev);
      if (envelopeKeyId && envelopeKeyId === prevId) {
        return [{keyId: prevId, key: prevKey}, primary];
      }
      candidates.push({keyId: prevId, key: prevKey});
    }
    return candidates;
  }

  encrypt(input: {
    tenantId: string;
    provider: ProviderId;
    plaintextSecret: string;
  }): EncryptedSecretPayload {
    const secret = String(input.plaintextSecret ?? '').trim();
    if (!secret) {
      throw new ModelGatewayError('API credential cannot be empty.', 400, 'INVALID_CREDENTIAL');
    }
    if (secret.length > 4096) {
      throw new ModelGatewayError('API credential exceeds maximum allowed length.', 400, 'INVALID_CREDENTIAL');
    }

    const key = this.resolvePrimaryKey();
    const keyId = this.getActiveKeyId();
    const iv = crypto.randomBytes(IV_LENGTH);
    const aad = Buffer.from(`${input.tenantId}|${input.provider}`, 'utf8');

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      ciphertextB64: encodeVersionedCiphertext(keyId, ciphertext.toString('base64')),
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
      keyVersion: this.keyVersion,
      keyId,
      maskedPreview: maskApiKey(secret),
    };
  }

  decrypt(input: {
    tenantId: string;
    provider: ProviderId;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
  }): string {
    const envelope = parseVersionedCiphertext(input.ciphertextB64);
    const candidates = this.resolveDecryptionCandidates(envelope.keyId);
    const aad = Buffer.from(`${input.tenantId}|${input.provider}`, 'utf8');
    const iv = Buffer.from(input.ivB64, 'base64');
    const authTag = Buffer.from(input.authTagB64, 'base64');
    const ciphertext = Buffer.from(envelope.rawCiphertextB64, 'base64');

    for (const candidate of candidates) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', candidate.key, iv);
        decipher.setAAD(aad);
        decipher.setAuthTag(authTag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return plaintext.toString('utf8');
      } catch {
        // Try next candidate key (rotation fallback)
      }
    }

    throw new ModelGatewayError(
      'Failed to decrypt stored model credential. Verify ORIGINZERO_MODEL_ENCRYPTION_KEY and ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY.',
      500,
      'DECRYPTION_FAILED'
    );
  }

  reencrypt(input: {
    tenantId: string;
    provider: ProviderId;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
  }): EncryptedSecretPayload {
    const plaintext = this.decrypt(input);
    return this.encrypt({
      tenantId: input.tenantId,
      provider: input.provider,
      plaintextSecret: plaintext,
    });
  }
}
