/**
 * Re-encrypts stored BYOM model credentials (`mi_model_credentials`) and
 * connector credentials (`mi_connector_credentials`) from a previous/legacy
 * AES-256-GCM key to the currently active `ORIGINZERO_MODEL_ENCRYPTION_KEY`.
 *
 * Usage:
 *   npx tsx scripts/reencrypt-credentials.ts --dry-run
 *   npx tsx scripts/reencrypt-credentials.ts
 *
 * Requires:
 *   ORIGINZERO_MODEL_ENCRYPTION_KEY (new primary key)
 *   ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY (old key being retired)
 */
import 'dotenv/config';
import {initializeDatabase, closeDatabase, getDatabase, getPostgresAdapter} from '../server/db/index.ts';
import type {PersistentDatabase} from '../server/db/persistentDb.ts';
import {CredentialVault} from '../server/model-intelligence/models/credentialVault.ts';
import {ConnectorSecretCrypto} from '../server/model-intelligence/connectors/connectorSecretCrypto.ts';
import type {ProviderId} from '../server/model-intelligence/models/types.ts';

const dryRun = process.argv.includes('--dry-run');

async function queryAll(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const db = getDatabase();
  if (db.driver === 'postgres') {
    const pg = getPostgresAdapter();
    if (!pg) throw new Error('PostgreSQL adapter not initialized.');
    let idx = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++idx}`);
    const res = await pg.executeQuery(pgSql, params);
    return res.rows as Array<Record<string, unknown>>;
  }
  const sqlite = (db as unknown as PersistentDatabase).getSqliteConnection();
  return sqlite.prepare(sql).all(...(params as any[])) as Array<Record<string, unknown>>;
}

async function exec(sql: string, params: unknown[] = []): Promise<void> {
  const db = getDatabase();
  if (db.driver === 'postgres') {
    const pg = getPostgresAdapter();
    if (!pg) throw new Error('PostgreSQL adapter not initialized.');
    let idx = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++idx}`);
    await pg.executeQuery(pgSql, params);
    return;
  }
  const sqlite = (db as unknown as PersistentDatabase).getSqliteConnection();
  sqlite.prepare(sql).run(...(params as any[]));
}

async function tableExists(name: string): Promise<boolean> {
  const db = getDatabase();
  if (db.driver === 'postgres') {
    const rows = await queryAll(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ? LIMIT 1`,
      [name]
    );
    return rows.length > 0;
  }
  const rows = await queryAll(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`, [name]);
  return rows.length > 0;
}

async function main(): Promise<void> {
  const vault = new CredentialVault();
  const connectorCrypto = new ConnectorSecretCrypto();

  if (!vault.isConfigured()) {
    console.error('ERROR: ORIGINZERO_MODEL_ENCRYPTION_KEY is missing or invalid.');
    process.exit(1);
  }

  await initializeDatabase();
  const now = new Date().toISOString();
  const summary = {
    mode: dryRun ? 'dry-run' : 'apply',
    activeKeyId: vault.getActiveKeyId(),
    activeKeyVersion: vault.getActiveKeyVersion(),
    modelCredentials: {scanned: 0, migrated: 0, skipped: 0, failed: 0},
    connectorCredentials: {scanned: 0, migrated: 0, skipped: 0, failed: 0},
  };

  if (await tableExists('mi_model_credentials')) {
    const rows = await queryAll(
      `SELECT credential_id, tenant_id, provider, ciphertext_b64, iv_b64, auth_tag_b64
         FROM mi_model_credentials`
    );
    for (const row of rows) {
      summary.modelCredentials.scanned += 1;
      const ciphertextB64 = String(row.ciphertext_b64 ?? '');
      if (!vault.needsReencryption(ciphertextB64)) {
        summary.modelCredentials.skipped += 1;
        continue;
      }
      try {
        const re = vault.reencrypt({
          tenantId: String(row.tenant_id),
          provider: String(row.provider) as ProviderId,
          ciphertextB64,
          ivB64: String(row.iv_b64),
          authTagB64: String(row.auth_tag_b64),
        });
        if (!dryRun) {
          await exec(
            `UPDATE mi_model_credentials
                SET ciphertext_b64 = ?, iv_b64 = ?, auth_tag_b64 = ?, key_version = ?, updated_at = ?
              WHERE tenant_id = ? AND credential_id = ?`,
            [
              re.ciphertextB64,
              re.ivB64,
              re.authTagB64,
              re.keyVersion,
              now,
              String(row.tenant_id),
              String(row.credential_id),
            ]
          );
        }
        summary.modelCredentials.migrated += 1;
      } catch (err) {
        summary.modelCredentials.failed += 1;
        console.error(
          `FAILED mi_model_credentials ${String(row.credential_id)}: ${err instanceof Error ? err.message : 'decrypt error'}`
        );
      }
    }
  }

  if (await tableExists('mi_connector_credentials')) {
    const rows = await queryAll(
      `SELECT credential_id, tenant_id, provider, ciphertext_b64, iv_b64, auth_tag_b64
         FROM mi_connector_credentials`
    );
    for (const row of rows) {
      summary.connectorCredentials.scanned += 1;
      const ciphertextB64 = String(row.ciphertext_b64 ?? '');
      if (!connectorCrypto.needsReencryption(ciphertextB64)) {
        summary.connectorCredentials.skipped += 1;
        continue;
      }
      try {
        const re = connectorCrypto.reencryptSecret({
          tenantId: String(row.tenant_id),
          provider: String(row.provider),
          ciphertextB64,
          ivB64: String(row.iv_b64),
          authTagB64: String(row.auth_tag_b64),
        });
        if (!dryRun) {
          await exec(
            `UPDATE mi_connector_credentials
                SET ciphertext_b64 = ?, iv_b64 = ?, auth_tag_b64 = ?, key_version = ?, updated_at = ?
              WHERE tenant_id = ? AND credential_id = ?`,
            [
              re.ciphertextB64,
              re.ivB64,
              re.authTagB64,
              re.keyVersion,
              now,
              String(row.tenant_id),
              String(row.credential_id),
            ]
          );
        }
        summary.connectorCredentials.migrated += 1;
      } catch (err) {
        summary.connectorCredentials.failed += 1;
        console.error(
          `FAILED mi_connector_credentials ${String(row.credential_id)}: ${err instanceof Error ? err.message : 'decrypt error'}`
        );
      }
    }
  }

  console.log(JSON.stringify(summary, null, 2));
  await closeDatabase().catch(() => {});

  if (summary.modelCredentials.failed > 0 || summary.connectorCredentials.failed > 0) {
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error('Re-encryption failed:', err instanceof Error ? err.message : String(err));
  await closeDatabase().catch(() => {});
  process.exit(1);
});
