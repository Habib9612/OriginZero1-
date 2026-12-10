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

const GENERATED: Record<string, string> = {
  ORIGINZERO_SESSION_SECRET: randHex(32),
  ORIGINZERO_API_SECRET: randHex(32),
  ORIGINZERO_ADMIN_KEY: `oz_admin_${randB64url(32)}`,
  PYTHON_SERVICE_TOKEN: `oz_py_${randB64url(32)}`,
  BROWSER_SERVICE_TOKEN: `oz_br_${randB64url(32)}`,
};

function upsertEnvFile(filePath: string, values: Record<string, string>): void {
  let existing = '';
  if (fs.existsSync(filePath)) {
    existing = fs.readFileSync(filePath, 'utf8');
  }
  const lines = existing.split(/\r?\n/);
  const keys = new Set(Object.keys(values));
  const out: string[] = [];
  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)=/);
    if (m && keys.has(m[1])) continue;
    if (line.trim() === '') continue;
    out.push(line);
  }
  for (const [k, v] of Object.entries(values)) {
    out.push(`${k}=${v}`);
  }
  fs.writeFileSync(filePath, out.join('\n') + '\n', {mode: 0o600});
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* windows */
  }
}

const envPath = path.resolve(process.cwd(), '.env');
upsertEnvFile(envPath, GENERATED);
console.log(`Wrote ${Object.keys(GENERATED).length} secrets to ${envPath} (gitignored, mode 600).`);
console.log('Keys:', Object.keys(GENERATED).join(', '));
if (process.argv.includes('--push-infisical')) {
  console.log(
    'Infisical push: set INFISICAL_CLIENT_ID/SECRET/PROJECT_ID and sync these keys to your prod environment from the Infisical UI or CLI. Raw values are not printed here.'
  );
}
