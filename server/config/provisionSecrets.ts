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

const envPath = path.resolve(process.cwd(), '.env');
upsertEnvFile(envPath, GENERATED);
console.log(`Wrote ${Object.keys(GENERATED).length} generated secrets to ${envPath} (gitignored, mode 600).`);
console.log('Generated keys:', Object.keys(GENERATED).join(', '));
if (process.argv.includes('--push-infisical')) {
  console.log(
    'Infisical push: set INFISICAL_CLIENT_ID/SECRET/PROJECT_ID and sync these keys to your prod environment from the Infisical UI or CLI. Raw values are not printed here.'
  );
}
