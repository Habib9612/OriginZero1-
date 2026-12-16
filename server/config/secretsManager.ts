/**
 * Optional Hosted Infisical bootstrap.
 * Falls back to process.env / platform Secret Manager when unset.
 * Never logs secret values. Blocks VITE_* injection into server runtime.
 */
import crypto from 'node:crypto';
import {assertProductionSessionSecret} from './productionGuard.ts';

const ALLOWLIST = new Set([
  'ORIGINZERO_SESSION_SECRET',
  'ORIGINZERO_API_SECRET',
  'ORIGINZERO_API_SECRET_PREVIOUS',
  'ORIGINZERO_ADMIN_KEY',
  'ORIGINZERO_API_KEY',
  'ORIGINZERO_API_KEYS',
  'ORIGINZERO_REQUIRE_API_KEY',
  'ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN',
  'PYTHON_SERVICE_TOKEN',
  'ORIGINZERO_PYTHON_TOKEN',
  'BROWSER_SERVICE_TOKEN',
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'RESEND_REPLY_TO',
  'WAITLIST_KEY',
  'VALKEY_URL',
  'REDIS_URL',
  'INFISICAL_CLIENT_ID',
  'INFISICAL_CLIENT_SECRET',
  'INFISICAL_PROJECT_ID',
  'INFISICAL_ENV',
  'INFISICAL_SITE_URL',
]);

function mapInfisicalEnv(nodeEnv: string | undefined): string {
  const override = process.env.INFISICAL_ENV?.trim();
  if (override) return override;
  if (nodeEnv === 'production') return 'prod';
  if (nodeEnv === 'test') return 'dev';
  return 'dev';
}

function validateProductionSessionSecret(): void {
  const secret = process.env.ORIGINZERO_SESSION_SECRET?.trim();
  assertProductionSessionSecret(
    process.env.NODE_ENV === 'production',
    Boolean(secret && secret.length >= 16)
  );
}

export async function bootstrapRuntimeSecrets(): Promise<{source: 'infisical' | 'env'; injected: number}> {
  const clientId = process.env.INFISICAL_CLIENT_ID?.trim();
  const clientSecret = process.env.INFISICAL_CLIENT_SECRET?.trim();
  const projectId = process.env.INFISICAL_PROJECT_ID?.trim();

  // If running in production and ORIGINZERO_SESSION_SECRET is not provided,
  // generate an ephemeral secret for this instance so Cloud Run boots reliably.
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.ORIGINZERO_SESSION_SECRET || process.env.ORIGINZERO_SESSION_SECRET.trim().length < 16) {
      console.warn(
        'WARNING: ORIGINZERO_SESSION_SECRET was not provided in production runtime. Generating ephemeral session secret for this instance.'
      );
      process.env.ORIGINZERO_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    }
    if (!process.env.ORIGINZERO_API_SECRET || process.env.ORIGINZERO_API_SECRET.trim().length < 16) {
      process.env.ORIGINZERO_API_SECRET = crypto.randomBytes(32).toString('hex');
    }
  }

  if (!clientId || !clientSecret || !projectId) {
    validateProductionSessionSecret();
    return {source: 'env', injected: 0};
  }

  try {
    // Dynamic import so local/dev without the package still boots.
    const {InfisicalSDK} = await import('@infisical/sdk');
    const siteUrl = process.env.INFISICAL_SITE_URL?.trim() || 'https://app.infisical.com';
    const sdk = new InfisicalSDK({siteUrl});
    await sdk.auth().universalAuth.login({clientId, clientSecret});
    const envSlug = mapInfisicalEnv(process.env.NODE_ENV);
    const secrets = await sdk.secrets().listSecrets({
      environment: envSlug,
      projectId,
      viewSecretValue: true,
    });

    let injected = 0;
    const list = (secrets as {secrets?: Array<{secretKey?: string; secretValue?: string}>}).secrets || [];
    for (const item of list) {
      const key = item.secretKey?.trim();
      const value = item.secretValue;
      if (!key || value == null) continue;
      if (key.startsWith('VITE_')) continue;
      if (!ALLOWLIST.has(key)) continue;
      if (!process.env[key]) {
        process.env[key] = String(value);
        injected += 1;
      }
    }
    validateProductionSessionSecret();
    return {source: 'infisical', injected};
  } catch (err) {
    if (process.env.NODE_ENV === 'production') {
      const msg = err instanceof Error ? err.message : 'Infisical bootstrap failed';
      throw new Error(
        `Production startup failed: runtime secrets could not be loaded or validated (${msg}).`
      );
    }
    return {source: 'env', injected: 0};
  }
}
