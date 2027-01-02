/**
 * Generate CSPRNG internal secrets into a gitignored .env (chmod 600).
 * Usage: npx tsx server/config/provisionSecrets.ts
 * Optional: --push-infisical (requires INFISICAL_* env + SDK; prints guidance only if unavailable)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function randHex(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}
function randB64url(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}
function randB64(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64');
}

const GENERATED: Record<string, string> = {
  ORIGINZERO_SESSION_SECRET: randHex(32),
  ORIGINZERO_API_SECRET: randHex(32),
  ORIGINZERO_ADMIN_KEY: `oz_admin_${randB64url(32)}`,
  ORIGINZERO_MODEL_ENCRYPTION_KEY: randB64(32),
  PYTHON_SERVICE_TOKEN: `oz_py_${randB64url(32)}`,
  BROWSER_SERVICE_TOKEN: `oz_br_${randB64url(32)}`,
};

function upsertEnvFile(filePath: string, values: Record<string, string>): void {
  const examplePath = path.resolve(process.cwd(), '.env.example');
  let existing = '';
  if (fs.existsSync(filePath)) {
    existing = fs.readFileSync(filePath, 'utf8');
  } else if (fs.existsSync(examplePath)) {
    existing = fs.readFileSync(examplePath, 'utf8');
  }

  const lines = existing.split(/\r?\n/);
  const remaining = new Map(Object.entries(values));
  const out: string[] = [];

  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && remaining.has(m[1])) {
      const key = m[1];
      const commentIdx = m[2].indexOf('#');
      const trailingComment = commentIdx >= 0 ? ` ${m[2].slice(commentIdx).trim()}` : '';
      out.push(`${key}=${remaining.get(key)!}${trailingComment}`);
      remaining.delete(key);
      continue;
    }
    out.push(line);
  }

  if (remaining.size > 0) {
    if (out.length > 0 && out[out.length - 1].trim() !== '') out.push('');
    for (const [k, v] of remaining.entries()) {
      out.push(`${k}=${v}`);
    }
  }

  fs.writeFileSync(filePath, out.join('\n').replace(/\n+$/, '\n'), {mode: 0o600});
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* windows */
  }
}

function parseEnvFile(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) {
      const value = m[2].split('#')[0].trim();
      map.set(m[1], value);
    }
  }
  return map;
}

function generateForKey(keyName: string): string | null {
  switch (keyName) {
    case 'ORIGINZERO_SESSION_SECRET':
    case 'ORIGINZERO_API_SECRET':
      return randHex(32);
    case 'ORIGINZERO_ADMIN_KEY':
      return `oz_admin_${randB64url(32)}`;
    case 'ORIGINZERO_MODEL_ENCRYPTION_KEY':
      return randB64(32);
    case 'PYTHON_SERVICE_TOKEN':
      return `oz_py_${randB64url(32)}`;
    case 'BROWSER_SERVICE_TOKEN':
      return `oz_br_${randB64url(32)}`;
    default:
      return null;
  }
}

const envPath = path.resolve(process.cwd(), '.env');
const rotateArg = process.argv.find((a) => a === '--rotate' || a.startsWith('--rotate='));

if (rotateArg) {
  const requested = rotateArg.includes('=') ? rotateArg.split('=')[1].trim() : '';
  const targetKeys = requested ? [requested] : ['ORIGINZERO_MODEL_ENCRYPTION_KEY'];
  const existingContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const existing = parseEnvFile(existingContent);
  const updates: Record<string, string> = {};

  for (const key of targetKeys) {
    const nextVal = generateForKey(key);
    if (!nextVal) {
      console.error(`Unsupported key for rotation: ${key}. Supported: ${Object.keys(GENERATED).join(', ')}`);
      process.exit(1);
    }
    if (key === 'ORIGINZERO_MODEL_ENCRYPTION_KEY') {
      const prevKey = existing.get('ORIGINZERO_MODEL_ENCRYPTION_KEY') || '';
      const prevVersionRaw = Number(existing.get('ORIGINZERO_MODEL_ENCRYPTION_KEY_VERSION') || '1');
      const prevVersion = Number.isFinite(prevVersionRaw) && prevVersionRaw >= 1 ? Math.trunc(prevVersionRaw) : 1;
      const prevKid = existing.get('ORIGINZERO_MODEL_ENCRYPTION_KEY_ID') || `v${prevVersion}`;
      const nextVersion = prevVersion + 1;
      const nextKid = `v${nextVersion}`;

      if (prevKey) {
        updates.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY = prevKey;
        updates.ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID = prevKid;
      }
      updates.ORIGINZERO_MODEL_ENCRYPTION_KEY = nextVal;
      updates.ORIGINZERO_MODEL_ENCRYPTION_KEY_ID = nextKid;
      updates.ORIGINZERO_MODEL_ENCRYPTION_KEY_VERSION = String(nextVersion);
    } else {
      updates[key] = nextVal;
    }
  }

  upsertEnvFile(envPath, updates);
  console.log(`Rotated ${targetKeys.join(', ')} in ${envPath} (mode 600). Raw secret values are not printed.`);
  if (targetKeys.includes('ORIGINZERO_MODEL_ENCRYPTION_KEY')) {
    console.log('\nSafe zero-downtime rotation order:');
    console.log('  1. Restart OriginZero so it loads both primary and PREVIOUS encryption keys.');
    console.log('  2. Verify health & decryption with: GET /api/ready');
    console.log('  3. Re-encrypt stored credentials: npx tsx scripts/reencrypt-credentials.ts --dry-run');
    console.log('     then run without --dry-run to rewrite all envelopes under the new key ID.');
    console.log('  4. Once re-encryption reports 0 pending rows, remove ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY and restart.');
  } else {
    console.log('\nNext step: restart affected services and revoke the old secret at the upstream/admin layer.');
  }
  console.log('See docs/SECRETS_ROTATION.md for full blast-radius and rollback procedures.');
} else {
  upsertEnvFile(envPath, GENERATED);
  console.log(`Wrote ${Object.keys(GENERATED).length} generated secrets to ${envPath} (gitignored, mode 600).`);
  console.log('Generated keys:', Object.keys(GENERATED).join(', '));
  if (process.argv.includes('--push-infisical')) {
    console.log(
      'Infisical push: set INFISICAL_CLIENT_ID/SECRET/PROJECT_ID and sync these keys to your prod environment from the Infisical UI or CLI. Raw values are not printed here.'
    );
  }
}
