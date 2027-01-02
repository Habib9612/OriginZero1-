/**
 * OriginZero Model Intelligence — AES-256-GCM Connector Secret Crypto.
 *
 * Uses the same master encryption key configuration (`ORIGINZERO_MODEL_ENCRYPTION_KEY`)
 * and HKDF-SHA256 derivation standard as the Phase 5 BYOM Credential Vault, while
 * supporting larger structured payloads (OAuth bundles, DB credentials, Service Account JSON).
 * Fails closed whenever the master key is missing or weak — never stores plaintext.
 */
import crypto from 'node:crypto';
import {
  encodeVersionedCiphertext,
  maskApiKey,
  normalizeKeyId,
  parseVersionedCiphertext,
} from '../models/credentialVault.ts';
import {ConnectorError, type ConnectorSecretPayload} from './types.ts';

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const MIN_PASSPHRASE_LENGTH = 16;
const MAX_SECRET_BYTES = 64 * 1024;

export interface EncryptedConnectorBlob {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: number;
  keyId: string;
  maskedPreview: string;
}

function resolveMasterKey(explicitKey?: string): Buffer {
  const trimmed = (explicitKey ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY ?? '').trim();
  if (!trimmed) {
    throw new ConnectorError(
      'Credential encryption key (ORIGINZERO_MODEL_ENCRYPTION_KEY) is not configured.',
      503,
      'ENCRYPTION_KEY_MISSING'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === KEY_LENGTH) return decoded;
  }
  if (trimmed.length < MIN_PASSPHRASE_LENGTH) {
    throw new ConnectorError(
      'Credential encryption key must be a 32-byte hex/base64 key or a passphrase of at least 16 characters.',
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

export function previewConnectorSecret(secret: ConnectorSecretPayload): string {
  const primary =
    secret.apiToken ||
    secret.accessToken ||
    secret.password ||
    secret.webhookSecret ||
    secret.connectionString ||
    secret.clientSecret ||
    secret.serviceAccountJson ||
    '';
  if (!primary) return '••••';
  return maskApiKey(primary);
}

export function redactSecretValues(message: string, secret?: ConnectorSecretPayload | null): string {
  let out = String(message ?? '');
  if (secret) {
    const candidates = [
      secret.accessToken,
      secret.refreshToken,
      secret.apiToken,
      secret.password,
      secret.connectionString,
      secret.clientSecret,
      secret.webhookSecret,
    ];
    for (const c of candidates) {
      if (c && c.length >= 4) out = out.split(c).join('[REDACTED]');
    }
  }
  return out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(xox[baprs]-[A-Za-z0-9-]{8,})/g, '[REDACTED]')
    .replace(/(gh[pousr]_[A-Za-z0-9]{10,})/g, '[REDACTED]')
    .replace(/(hf_[A-Za-z0-9]{10,})/g, '[REDACTED]')
    .replace(/(oz_admin_[A-Za-z0-9_-]{10,})/g, '[REDACTED]')
    .replace(/(oz_py_[A-Za-z0-9_-]{10,})/g, '[REDACTED]')
    .replace(/(secret_[A-Za-z0-9]{10,})/g, '[REDACTED]')
    .replace(/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, '$1[REDACTED]@');
}

export class ConnectorSecretCrypto {
  private readonly explicitKey?: string;
  private readonly explicitKeyId?: string;
  private readonly explicitPreviousKey?: string;
  private readonly explicitPreviousKeyId?: string;
  private readonly keyVersion: number;

  constructor(
    options: {
      masterKey?: string;
      keyId?: string;
      keyVersion?: number;
      previousMasterKey?: string;
      previousKeyId?: string;
    } = {}
  ) {
    this.explicitKey = options.masterKey;
    this.explicitKeyId = options.keyId;
    this.explicitPreviousKey = options.previousMasterKey;
    this.explicitPreviousKeyId = options.previousKeyId;
    const envVersion = Number(process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY_VERSION ?? 1);
    const resolvedVersion = options.keyVersion ?? (Number.isFinite(envVersion) && envVersion >= 1 ? envVersion : 1);
    this.keyVersion = Math.max(1, Math.trunc(resolvedVersion));
  }

  getActiveKeyId(): string {
    return normalizeKeyId(this.explicitKeyId ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY_ID, `v${this.keyVersion}`);
  }

  needsReencryption(ciphertextB64: string): boolean {
    const parsed = parseVersionedCiphertext(ciphertextB64);
    if (!parsed.versioned) return true;
    return parsed.keyId !== this.getActiveKeyId();
  }

  isConfigured(): boolean {
    try {
      resolveMasterKey(this.explicitKey);
      return true;
    } catch {
      return false;
    }
  }

  private resolveDecryptionCandidates(envelopeKeyId: string | null): Buffer[] {
    const primary = resolveMasterKey(this.explicitKey);
    const rawPrev = (this.explicitPreviousKey ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY ?? '').trim();
    if (!rawPrev) return [primary];

    const prevId = normalizeKeyId(
      this.explicitPreviousKeyId ?? process.env.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID,
      'prev'
    );
    const prev = resolveMasterKey(rawPrev);
    if (envelopeKeyId && envelopeKeyId === prevId) {
      return [prev, primary];
    }
    return [primary, prev];
  }

  encryptSecret(input: {
    tenantId: string;
    provider: string;
    payload: ConnectorSecretPayload;
  }): EncryptedConnectorBlob {
    const serialized = JSON.stringify(input.payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_SECRET_BYTES) {
      throw new ConnectorError('Connector credential payload exceeds maximum allowed size.', 400, 'INVALID_CREDENTIAL');
    }
    const key = resolveMasterKey(this.explicitKey);
    const keyId = this.getActiveKeyId();
    const iv = crypto.randomBytes(IV_LENGTH);
    const aad = Buffer.from(`${input.tenantId}|connector|${input.provider}`, 'utf8');
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(serialized, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertextB64: encodeVersionedCiphertext(keyId, ciphertext.toString('base64')),
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
      keyVersion: this.keyVersion,
      keyId,
      maskedPreview: previewConnectorSecret(input.payload),
    };
  }

  decryptSecret(input: {
    tenantId: string;
    provider: string;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
  }): ConnectorSecretPayload {
    const envelope = parseVersionedCiphertext(input.ciphertextB64);
    const candidates = this.resolveDecryptionCandidates(envelope.keyId);
    const aad = Buffer.from(`${input.tenantId}|connector|${input.provider}`, 'utf8');
    const iv = Buffer.from(input.ivB64, 'base64');
    const authTag = Buffer.from(input.authTagB64, 'base64');
    const rawCipher = Buffer.from(envelope.rawCiphertextB64, 'base64');

    for (const key of candidates) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(aad);
        decipher.setAuthTag(authTag);
        const plain = Buffer.concat([decipher.update(rawCipher), decipher.final()]).toString('utf8');
        return JSON.parse(plain) as ConnectorSecretPayload;
      } catch {
        // Try next candidate key
      }
    }

    throw new ConnectorError(
      'Failed to decrypt connector credential. Verify ORIGINZERO_MODEL_ENCRYPTION_KEY and ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY.',
      500,
      'DECRYPTION_FAILED'
    );
  }

  reencryptSecret(input: {
    tenantId: string;
    provider: string;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
  }): EncryptedConnectorBlob {
    const payload = this.decryptSecret(input);
    return this.encryptSecret({
      tenantId: input.tenantId,
      provider: input.provider,
      payload,
    });
  }

  encryptString(aadContext: string, plaintext: string): {ciphertextB64: string; ivB64: string; authTagB64: string} {
    const key = resolveMasterKey(this.explicitKey);
    const keyId = this.getActiveKeyId();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aadContext, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      ciphertextB64: encodeVersionedCiphertext(keyId, ciphertext.toString('base64')),
      ivB64: iv.toString('base64'),
      authTagB64: cipher.getAuthTag().toString('base64'),
    };
  }

  decryptString(aadContext: string, ciphertextB64: string, ivB64: string, authTagB64: string): string {
    const envelope = parseVersionedCiphertext(ciphertextB64);
    const candidates = this.resolveDecryptionCandidates(envelope.keyId);
    const aad = Buffer.from(aadContext, 'utf8');
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(authTagB64, 'base64');
    const rawCipher = Buffer.from(envelope.rawCiphertextB64, 'base64');

    for (const key of candidates) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(aad);
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(rawCipher), decipher.final()]).toString('utf8');
      } catch {
        // Try next candidate key
      }
    }
    throw new ConnectorError(
      'Failed to decrypt encrypted string value. Verify ORIGINZERO_MODEL_ENCRYPTION_KEY.',
      500,
      'DECRYPTION_FAILED'
    );
  }
}
