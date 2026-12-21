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
  maskedPreview: string;
}

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const MIN_PASSPHRASE_LENGTH = 16;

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

export function sanitizeSecretFromMessage(message: string, secrets: Array<string | null | undefined>): string {
  let out = String(message ?? '');
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  out = out
    .replace(/(sk-[a-zA-Z0-9_-]{8,})/g, '[REDACTED]')
    .replace(/(AIza[a-zA-Z0-9_-]{12,})/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
  return out;
}

export class CredentialVault {
  private readonly explicitKeyRaw?: string;
  private readonly keyVersion: number;

  constructor(options: {masterKey?: string; keyVersion?: number} = {}) {
    this.explicitKeyRaw = options.masterKey;
    this.keyVersion = Math.max(1, Math.trunc(options.keyVersion ?? 1));
  }

  isConfigured(): boolean {
    try {
      this.resolveKey();
      return true;
    } catch {
      return false;
    }
  }

  private resolveKey(): Buffer {
    const raw = this.explicitKeyRaw ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY ?? '';
    return parseMasterKey(raw);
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

    const key = this.resolveKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const aad = Buffer.from(`${input.tenantId}|${input.provider}`, 'utf8');

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      ciphertextB64: ciphertext.toString('base64'),
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
      keyVersion: this.keyVersion,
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
    const key = this.resolveKey();
    const aad = Buffer.from(`${input.tenantId}|${input.provider}`, 'utf8');

    try {
      const iv = Buffer.from(input.ivB64, 'base64');
      const authTag = Buffer.from(input.authTagB64, 'base64');
      const ciphertext = Buffer.from(input.ciphertextB64, 'base64');

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(authTag);

      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return plaintext.toString('utf8');
    } catch {
      throw new ModelGatewayError(
        'Failed to decrypt stored model credential. Verify the master encryption key.',
        500,
        'DECRYPTION_FAILED'
      );
    }
  }
}
