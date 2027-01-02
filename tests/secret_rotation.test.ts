/**
 * Verifies zero-downtime key-versioning rotation for CredentialVault and ConnectorSecretCrypto.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {describe, it} from 'node:test';
import {
  CredentialVault,
  parseVersionedCiphertext,
  sanitizeSecretFromMessage,
} from '../server/model-intelligence/models/credentialVault.ts';
import {ConnectorSecretCrypto, redactSecretValues} from '../server/model-intelligence/connectors/connectorSecretCrypto.ts';

describe('Encryption key versioning & rotation', () => {
  const keyV1 = crypto.randomBytes(32).toString('base64');
  const keyV2 = crypto.randomBytes(32).toString('base64');

  it('encrypts with old key, decrypts with new primary + previous fallback, then re-encrypts cleanly', () => {
    const oldVault = new CredentialVault({masterKey: keyV1, keyId: 'v1', keyVersion: 1});
    const encrypted = oldVault.encrypt({
      tenantId: 'tenant_rot',
      provider: 'openai',
      plaintextSecret: 'sk-test-rotation-secret-123456',
    });

    assert.equal(encrypted.keyId, 'v1');
    assert.ok(encrypted.ciphertextB64.startsWith('v2:v1:'));

    // New primary key WITHOUT previous key must fail closed
    const newOnlyVault = new CredentialVault({masterKey: keyV2, keyId: 'v2', keyVersion: 2});
    assert.throws(() =>
      newOnlyVault.decrypt({
        tenantId: 'tenant_rot',
        provider: 'openai',
        ciphertextB64: encrypted.ciphertextB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
      })
    );

    // New primary key WITH previous key succeeds and flags row as needing re-encryption
    const transitionVault = new CredentialVault({
      masterKey: keyV2,
      keyId: 'v2',
      keyVersion: 2,
      previousMasterKey: keyV1,
      previousKeyId: 'v1',
    });
    assert.equal(transitionVault.needsReencryption(encrypted.ciphertextB64), true);

    const decrypted = transitionVault.decrypt({
      tenantId: 'tenant_rot',
      provider: 'openai',
      ciphertextB64: encrypted.ciphertextB64,
      ivB64: encrypted.ivB64,
      authTagB64: encrypted.authTagB64,
    });
    assert.equal(decrypted, 'sk-test-rotation-secret-123456');

    const reencrypted = transitionVault.reencrypt({
      tenantId: 'tenant_rot',
      provider: 'openai',
      ciphertextB64: encrypted.ciphertextB64,
      ivB64: encrypted.ivB64,
      authTagB64: encrypted.authTagB64,
    });
    assert.equal(reencrypted.keyId, 'v2');
    assert.equal(reencrypted.keyVersion, 2);
    assert.equal(transitionVault.needsReencryption(reencrypted.ciphertextB64), false);

    // After dropping old key, re-encrypted envelope decrypts with new key alone
    const afterDrop = newOnlyVault.decrypt({
      tenantId: 'tenant_rot',
      provider: 'openai',
      ciphertextB64: reencrypted.ciphertextB64,
      ivB64: reencrypted.ivB64,
      authTagB64: reencrypted.authTagB64,
    });
    assert.equal(afterDrop, 'sk-test-rotation-secret-123456');
  });

  it('supports legacy unversioned AES-256-GCM ciphertexts during rotation', () => {
    const keyBuf = Buffer.from(keyV1, 'base64');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
    cipher.setAAD(Buffer.from('tenant_leg|openai', 'utf8'));
    const rawCipher = Buffer.concat([cipher.update('sk-legacy-key-999999', 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const legacyB64 = rawCipher.toString('base64');

    assert.equal(parseVersionedCiphertext(legacyB64).versioned, false);

    const transitionVault = new CredentialVault({
      masterKey: keyV2,
      keyId: 'v2',
      keyVersion: 2,
      previousMasterKey: keyV1,
      previousKeyId: 'v1',
    });
    assert.equal(transitionVault.needsReencryption(legacyB64), true);
    const plain = transitionVault.decrypt({
      tenantId: 'tenant_leg',
      provider: 'openai',
      ciphertextB64: legacyB64,
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
    });
    assert.equal(plain, 'sk-legacy-key-999999');
  });

  it('rotates connector credentials with ConnectorSecretCrypto', () => {
    const c1 = new ConnectorSecretCrypto({masterKey: keyV1, keyId: 'k1', keyVersion: 1});
    const enc = c1.encryptSecret({
      tenantId: 'tenant_c',
      provider: 'github',
      payload: {apiToken: 'ghp_exampletoken1234567890'},
    });
    const cTransition = new ConnectorSecretCrypto({
      masterKey: keyV2,
      keyId: 'k2',
      keyVersion: 2,
      previousMasterKey: keyV1,
      previousKeyId: 'k1',
    });
    const re = cTransition.reencryptSecret({
      tenantId: 'tenant_c',
      provider: 'github',
      ciphertextB64: enc.ciphertextB64,
      ivB64: enc.ivB64,
      authTagB64: enc.authTagB64,
    });
    assert.equal(re.keyId, 'k2');
    const c2 = new ConnectorSecretCrypto({masterKey: keyV2, keyId: 'k2', keyVersion: 2});
    const dec = c2.decryptSecret({
      tenantId: 'tenant_c',
      provider: 'github',
      ciphertextB64: re.ciphertextB64,
      ivB64: re.ivB64,
      authTagB64: re.authTagB64,
    });
    assert.equal(dec.apiToken, 'ghp_exampletoken1234567890');
  });

  it('redacts BYOM, sidecar, admin, and HuggingFace token patterns from error messages', () => {
    const msg =
      'Failed with sk-abc123456789, hf_ABCDEFGH123456, oz_py_secretToken12345, oz_admin_tokenValue12345, AIzaSyDummyKey123456';
    const sanitized = sanitizeSecretFromMessage(msg);
    assert.ok(!sanitized.includes('sk-abc123456789'));
    assert.ok(!sanitized.includes('hf_ABCDEFGH123456'));
    assert.ok(!sanitized.includes('oz_py_secretToken12345'));
    assert.ok(!sanitized.includes('oz_admin_tokenValue12345'));
    assert.ok(!sanitized.includes('AIzaSyDummyKey123456'));

    const connRedacted = redactSecretValues('token oz_py_secretToken12345 and hf_ABCDEFGH123456');
    assert.ok(!connRedacted.includes('oz_py_secretToken12345'));
    assert.ok(!connRedacted.includes('hf_ABCDEFGH123456'));
  });
});
