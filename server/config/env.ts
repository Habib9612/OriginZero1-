import crypto from 'node:crypto';
import {assertProductionSessionSecret, assertProductionStrictConfig} from './productionGuard.ts';
import {ConfigurationError} from './errors.ts';
export {ConfigurationError} from './errors.ts';
import type {DatabaseConfig} from '../db/databaseTypes.ts';
import {validateDatabaseConfig} from '../db/index.ts';
import dotenv from 'dotenv';

dotenv.config({quiet: true});

export type RuntimeEnvironment = 'development' | 'staging' | 'production' | 'test';
export type SecretSource = 'env' | 'generated_ephemeral';

export interface OriginZeroConfig {
  environment: RuntimeEnvironment;
  isDevelopment: boolean;
  isProduction: boolean;
  server: {
    port: number;
    disableHmr: boolean;
  };
  database: DatabaseConfig;
  valkey: {
    url: string | null;
    cacheTtlSeconds: number;
    maxEntries: number;
    maxBytes: number;
    rateLimitEnabled: boolean;
    fallbackMode: 'memory_lru';
  };
  auth: {
    sessionSecret: string;
    sessionSecretSource: SecretSource;
    apiSigningSecret: string;
    apiSigningSecretPrevious: string | null;
    apiSigningSecretSource: SecretSource;
    sessionTtlSeconds: number;
    apiKeys: string[];
    adminKey: string | null;
    requireApiKey: boolean;
    allowAnonymousPreviewFallback: boolean;
    allowUnverifiedDev: boolean;
    allowPreviewAuth: boolean;
    previewConcurrencyLimit: number;
    tenantConcurrencyLimit: number;
    tenantRateLimitPerMin: number;
  };
  email: {
    resendApiKey: string | null;
    resendFromEmail: string | null;
    resendReplyTo: string | null;
  };
  request: {
    timeoutMs: number;
    maxBytes: number;
    maxRedirects: number;
    maxConcurrency: number;
    retryMaxAttempts: number;
    userAgent: string;
  };
  browserService: {
    enabled: boolean;
    browserActionsEnabled: boolean;
    url: string | null;
    token: string | null;
    timeoutMs: number;
    maxConcurrentBrowsers: number;
    maxRendersPerBrowser: number;
    maxTotalBytesPerRender: number;
    chromiumExecutablePath: string | null;
    minMemoryMb: number;
  };
  extractionRescue: {
    timeoutMs: number;
    maxConcurrency: number;
  };
  security: {
    corsAllowedOrigins: string[];
    trustProxy: boolean | number | string;
  };
  billing: {
    stripeSecretKey: string | null;
    stripeWebhookSecret: string | null;
    appPublicUrl: string | null;
    stripePriceIds: {
      PRO: string | null;
      SCALE: string | null;
      ENTERPRISE: string | null;
    };
  };
  research: {
    enabled: boolean;
    geminiApiKey: string | null;
    model: string;
    maxSources: number;
    maxSourceChars: number;
    timeoutMs: number;
    maxOutputTokens: number;
  };
  modelStudio: {
    litellmEnabled: boolean;
    litellmProxyUrl: string | null;
    litellmMasterKey: string | null;
    llamafactoryEnabled: boolean;
    llamafactoryApiUrl: string | null;
    llamafactoryApiToken: string | null;
    comparisonEvalEnabled: boolean;
    evalRegressionThresholdPct: number;
    syntheticDataEnabled: boolean;
    finetuningEnabled: boolean;
  };
  workloadIsolation: {
    interactiveMaxConcurrent: number;
    agentMaxConcurrent: number;
    backgroundMaxConcurrent: number;
    liveInteractiveAgentRatioPct: number;
    backgroundQueueLimit: number;
  };
  sirActiveRouting: {
    enabled: boolean;
    mode: 'advisory' | 'enforce';
  };
  growth: {
    waitlistEnabled: boolean;
    analyticsEnabled: boolean;
    digestEmailsEnabled: boolean;
  };
}

function clampInt(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!rawValue || !rawValue.trim()) return fallback;
  const parsed = Number(rawValue.trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function parseBooleanFlag(rawValue: string | undefined, fallback: boolean): boolean {
  if (!rawValue || !rawValue.trim()) return fallback;
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

function resolvePort(argv: string[], envPort: string | undefined): number {
  const portIdx = argv.indexOf('--port');
  if (portIdx !== -1 && argv[portIdx + 1]) {
    const parsed = Number(argv[portIdx + 1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const eqArg = argv.find((arg) => arg.startsWith('--port='));
  if (eqArg) {
    const parsed = Number(eqArg.slice('--port='.length));
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return clampInt(envPort, 3000, 1, 65535);
}

export function resolveServerPort(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv
): number {
  return resolvePort(argv, env.PORT);
}

function parseTrustProxy(rawValue: string | undefined): boolean | number | string {
  const trimmed = rawValue?.trim();
  if (!trimmed) return 1;
  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') return false;
  if (lower === 'true') return true;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 1;
  }
  return trimmed;
}

/**
 * Resolve the active runtime environment code.
 *
 * Priority:
 *   1. ORIGINZERO_ENV_CODE  (explicit platform environment code)
 *   2. NODE_ENV             (standard Node convention)
 *
 * Supported codes: development | staging | production | test
 * Aliases: dev → development, stage → staging, prod → production
 * Unknown values fall back to 'development'.
 */
export function resolveEnvironment(
  envCode: string | undefined,
  nodeEnv: string | undefined
): RuntimeEnvironment {
  const candidates = [envCode, nodeEnv];
  for (const raw of candidates) {
    const normalized = (raw || '').trim().toLowerCase();
    if (normalized === 'production' || normalized === 'prod') return 'production';
    if (normalized === 'staging' || normalized === 'stage') return 'staging';
    if (normalized === 'test') return 'test';
    if (normalized === 'development' || normalized === 'dev') return 'development';
  }
  return 'development';
}

function sanitizeOptionalHttpUrl(rawUrl: string | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}


function parseMinMemoryMb(rawValue: string | undefined, fallback = 512): number {
  if (rawValue === undefined || rawValue.trim() === '') return fallback;
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigurationError(
      `Invalid ORIGINZERO_LIVE_MIN_MEMORY_MB "${rawValue}": must be a non-negative integer in MB.`
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_048_576) {
    throw new ConfigurationError(
      `Invalid ORIGINZERO_LIVE_MIN_MEMORY_MB "${rawValue}": must be between 0 and 1048576 MB.`
    );
  }
  return parsed;
}

function parseCorsAllowedOrigins(rawValue: string | undefined): string[] {
  if (!rawValue || !rawValue.trim()) return [];
  const entries = rawValue
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const normalized: string[] = [];
  for (const entry of entries) {
    if (entry === '*') {
      throw new ConfigurationError(
        'Wildcard (*) is not permitted in ORIGINZERO_CORS_ORIGINS; specify explicit origin URLs.'
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new ConfigurationError(
        `Invalid ORIGINZERO_CORS_ORIGINS entry "${entry}": must be a valid http:// or https:// origin.`
      );
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ConfigurationError(
        `Invalid ORIGINZERO_CORS_ORIGINS protocol for "${entry}": only http:// and https:// are allowed.`
      );
    }
    if (!normalized.includes(parsed.origin)) {
      normalized.push(parsed.origin);
    }
  }
  return normalized;
}

export function loadOriginZeroConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv
): OriginZeroConfig {
  const environment = resolveEnvironment(env.ORIGINZERO_ENV_CODE, env.NODE_ENV);
  const isProduction = environment === 'production';
  const isDevelopment = !isProduction;

  const envSessionSecret = env.ORIGINZERO_SESSION_SECRET?.trim();
  if (envSessionSecret && envSessionSecret.length < 16) {
    throw new ConfigurationError(
      'ORIGINZERO_SESSION_SECRET must be at least 16 characters when set.'
    );
  }
  const hasValidSessionSecret = Boolean(envSessionSecret && envSessionSecret.length >= 16);
  const requireExplicitSessionSecret = parseBooleanFlag(env.ORIGINZERO_REQUIRE_SESSION_SECRET, false);

  assertProductionSessionSecret(isProduction, hasValidSessionSecret, requireExplicitSessionSecret);

  const sessionSecret = hasValidSessionSecret
    ? envSessionSecret!
    : crypto.randomBytes(32).toString('hex');

  const envApiSecret = env.ORIGINZERO_API_SECRET?.trim();
  if (envApiSecret && envApiSecret.length < 16) {
    throw new ConfigurationError(
      'ORIGINZERO_API_SECRET must be at least 16 characters when set.'
    );
  }
  const hasValidApiSecret = Boolean(envApiSecret && envApiSecret.length >= 16);

  const apiSigningSecret = hasValidApiSecret
    ? envApiSecret!
    : hasValidSessionSecret
      ? envSessionSecret!
      : crypto.randomBytes(32).toString('hex');

  const apiSigningSecretPrevious = env.ORIGINZERO_API_SECRET_PREVIOUS?.trim() || null;
  if (apiSigningSecretPrevious && apiSigningSecretPrevious.length < 16) {
    throw new ConfigurationError(
      'ORIGINZERO_API_SECRET_PREVIOUS must be at least 16 characters when set.'
    );
  }

  const multiKeys = (env.ORIGINZERO_API_KEYS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const singleKey = env.ORIGINZERO_API_KEY?.trim();
  const apiKeys = Array.from(new Set(singleKey ? [...multiKeys, singleKey] : multiKeys));

  // NODE_ENV=production must always require API-key authentication.
  // ORIGINZERO_REQUIRE_API_KEY=false must not disable authentication in production.
  const requireApiKey = isProduction ? true : parseBooleanFlag(env.ORIGINZERO_REQUIRE_API_KEY, false);

  const rawAdminKey = env.ORIGINZERO_ADMIN_KEY?.trim() || null;
  if (isProduction && rawAdminKey && rawAdminKey.length < 16) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_ADMIN_KEY must be at least 16 characters in production mode.'
    );
  }
  const adminKey = rawAdminKey;
  const productionStrict = parseBooleanFlag(env.ORIGINZERO_PRODUCTION_STRICT, false);
  assertProductionStrictConfig({
    isProduction,
    strictMode: productionStrict,
    hasValidSessionSecret,
    hasValidApiSecret,
    adminKey,
    modelEncryptionKey: env.ORIGINZERO_MODEL_ENCRYPTION_KEY,
  });

  const browserEnabled =
    parseBooleanFlag(env.BROWSER_SERVICE_ENABLED, true) &&
    parseBooleanFlag(env.ORIGINZERO_LIVE_ENABLED, true);

  const valkeyUrl = env.VALKEY_URL?.trim() || env.REDIS_URL?.trim() || null;
  const database = validateDatabaseConfig(env);

  return {
    environment,
    isDevelopment,
    isProduction,
    server: {
      port: resolvePort(argv, env.PORT),
      disableHmr: parseBooleanFlag(env.DISABLE_HMR, false),
    },
    database,
    valkey: {
      url: valkeyUrl,
      cacheTtlSeconds: clampInt(env.ORIGINZERO_CACHE_TTL_SECONDS, 300, 10, 86400),
      maxEntries: clampInt(env.ORIGINZERO_CACHE_MAX_ENTRIES, 1000, 50, 25000),
      maxBytes: clampInt(env.ORIGINZERO_CACHE_MAX_MB, 64, 4, 1024) * 1024 * 1024,
      rateLimitEnabled: parseBooleanFlag(env.ORIGINZERO_VALKEY_RATE_LIMIT, true),
      fallbackMode: 'memory_lru',
    },
    auth: {
      sessionSecret,
      sessionSecretSource: hasValidSessionSecret ? 'env' : 'generated_ephemeral',
      apiSigningSecret,
      apiSigningSecretPrevious,
      apiSigningSecretSource: hasValidApiSecret
        ? 'env'
        : hasValidSessionSecret
          ? 'env'
          : 'generated_ephemeral',
      sessionTtlSeconds: clampInt(env.ORIGINZERO_SESSION_TTL_SECONDS, 43200, 300, 604800),
      apiKeys,
      adminKey,
      requireApiKey,
      allowAnonymousPreviewFallback: isProduction ? false : !requireApiKey,
    allowUnverifiedDev: isProduction ? false : parseBooleanFlag(env.ORIGINZERO_ALLOW_UNVERIFIED_DEV, false),
    allowPreviewAuth: isProduction ? false : parseBooleanFlag(env.ORIGINZERO_ALLOW_PREVIEW_AUTH, false),
      previewConcurrencyLimit: clampInt(env.ORIGINZERO_API_PREVIEW_CONCURRENCY, 4, 1, 32),
      tenantConcurrencyLimit: clampInt(env.ORIGINZERO_API_TENANT_CONCURRENCY, 12, 1, 64),
      tenantRateLimitPerMin: clampInt(env.ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN, 120, 1, 10000),
    },
    email: {
      resendApiKey: env.RESEND_API_KEY?.trim() || null,
      resendFromEmail: env.RESEND_FROM_EMAIL?.trim() || null,
      resendReplyTo: env.RESEND_REPLY_TO?.trim() || null,
    },
    request: {
      timeoutMs: clampInt(env.ORIGINZERO_REQUEST_TIMEOUT_MS, 6500, 1000, 30000),
      maxBytes: clampInt(env.ORIGINZERO_REQUEST_MAX_BYTES, 2 * 1024 * 1024, 64 * 1024, 5 * 1024 * 1024),
      maxRedirects: clampInt(env.ORIGINZERO_REQUEST_MAX_REDIRECTS, 5, 0, 10),
      maxConcurrency: clampInt(env.ORIGINZERO_REQUEST_MAX_CONCURRENCY, 40, 1, 200),
      retryMaxAttempts: clampInt(env.ORIGINZERO_REQUEST_MAX_RETRIES, 3, 1, 5),
      userAgent:
        env.ORIGINZERO_REQUEST_USER_AGENT?.trim() ||
        'OriginZero-Retriever/0.1 (+https://github.com/Habib9612/OriginZero1-)',
    },
    browserService: {
      enabled: browserEnabled,
      browserActionsEnabled: parseBooleanFlag(
        env.ORIGINZERO_BROWSER_ACTIONS_ENABLED ?? env.ORIGINZERO_BROWSER_ACTIONS,
        false
      ),
      url: sanitizeOptionalHttpUrl(env.BROWSER_SERVICE_URL),
      token: env.BROWSER_SERVICE_TOKEN?.trim() || null,
      timeoutMs: clampInt(env.BROWSER_SERVICE_TIMEOUT_MS, 8000, 2000, 30000),
      maxConcurrentBrowsers: clampInt(env.MAX_LIVE_BROWSERS, 2, 1, 10),
      maxRendersPerBrowser: clampInt(env.BROWSER_MAX_RENDERS_PER_INSTANCE, 100, 1, 5000),
      maxTotalBytesPerRender: clampInt(
        env.BROWSER_MAX_TOTAL_BYTES,
        8 * 1024 * 1024,
        512 * 1024,
        50 * 1024 * 1024
      ),
      chromiumExecutablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() || null,
      minMemoryMb: parseMinMemoryMb(env.ORIGINZERO_LIVE_MIN_MEMORY_MB, 512),
    },
    extractionRescue: {
      timeoutMs: clampInt(env.PYTHON_RESCUE_TIMEOUT_MS, 2500, 300, 10000),
      maxConcurrency: clampInt(env.PYTHON_MAX_CONCURRENCY, 4, 1, 16),
    },
    security: {
      corsAllowedOrigins: parseCorsAllowedOrigins(env.ORIGINZERO_CORS_ORIGINS),
      trustProxy: parseTrustProxy(env.ORIGINZERO_TRUST_PROXY),
    },
    billing: {
      stripeSecretKey: env.STRIPE_SECRET_KEY?.trim() || null,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
      appPublicUrl: sanitizeOptionalHttpUrl(
        env.ORIGINZERO_PUBLIC_URL || env.ORIGINZERO_APP_PUBLIC_URL || env.APP_URL
      ),
      stripePriceIds: {
        PRO: env.STRIPE_PRICE_ID_PRO?.trim() || null,
        SCALE: env.STRIPE_PRICE_ID_SCALE?.trim() || null,
        ENTERPRISE: env.STRIPE_PRICE_ID_ENTERPRISE?.trim() || null,
      },
    },
    research: {
      enabled: parseBooleanFlag(env.ORIGINZERO_RESEARCH_ENABLED, false),
      geminiApiKey: env.GEMINI_API_KEY?.trim() || null,
      model: env.ORIGINZERO_RESEARCH_MODEL?.trim() || 'gemini-2.5-flash',
      maxSources: clampInt(env.ORIGINZERO_RESEARCH_MAX_SOURCES, 5, 1, 10),
      maxSourceChars: clampInt(env.ORIGINZERO_RESEARCH_MAX_SOURCE_CHARS, 12000, 1000, 50000),
      timeoutMs: clampInt(env.ORIGINZERO_RESEARCH_TIMEOUT_MS, 45000, 5000, 120000),
      maxOutputTokens: clampInt(env.ORIGINZERO_RESEARCH_MAX_OUTPUT_TOKENS, 1024, 128, 4096),
    },
    modelStudio: {
      litellmEnabled: parseBooleanFlag(env.LITELLM_ENABLED, false),
      litellmProxyUrl: sanitizeOptionalHttpUrl(env.LITELLM_PROXY_URL),
      litellmMasterKey: env.LITELLM_MASTER_KEY?.trim() || null,
      llamafactoryEnabled: parseBooleanFlag(env.LLAMAFACTORY_ENABLED, false),
      llamafactoryApiUrl: sanitizeOptionalHttpUrl(env.LLAMAFACTORY_API_URL),
      llamafactoryApiToken: env.LLAMAFACTORY_API_TOKEN?.trim() || null,
      comparisonEvalEnabled: parseBooleanFlag(env.COMPARISON_EVAL_ENABLED, false),
      evalRegressionThresholdPct: clampInt(env.EVAL_REGRESSION_THRESHOLD_PCT, 5, 0, 100),
      syntheticDataEnabled: parseBooleanFlag(env.SYNTHETIC_DATA_ENABLED, false),
      finetuningEnabled: parseBooleanFlag(env.ORIGINZERO_FINETUNING_ENABLED, false),
    },
    workloadIsolation: {
      interactiveMaxConcurrent: clampInt(env.ORIGINZERO_LANE_INTERACTIVE_MAX, 24, 1, 256),
      agentMaxConcurrent: clampInt(env.ORIGINZERO_LANE_AGENT_MAX, 16, 1, 256),
      backgroundMaxConcurrent: clampInt(env.ORIGINZERO_LANE_BACKGROUND_MAX, 8, 1, 128),
      liveInteractiveAgentRatioPct: clampInt(env.ORIGINZERO_LIVE_INTERACTIVE_AGENT_RATIO_PCT, 70, 50, 95),
      backgroundQueueLimit: clampInt(env.ORIGINZERO_LANE_BACKGROUND_QUEUE_LIMIT, 64, 1, 1024),
    },
    sirActiveRouting: {
      enabled: parseBooleanFlag(env.ORIGINZERO_SIR_ACTIVE_ROUTING, false),
      mode: env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE?.trim().toLowerCase() === 'enforce' ? 'enforce' : 'advisory',
    },
    growth: {
      waitlistEnabled: parseBooleanFlag(env.ORIGINZERO_WAITLIST_ENABLED, false),
      analyticsEnabled: parseBooleanFlag(env.ORIGINZERO_ANALYTICS_ENABLED, true),
      digestEmailsEnabled: parseBooleanFlag(env.ORIGINZERO_DIGEST_EMAILS_ENABLED, false),
    },
  };
}

export function getSanitizedConfigSummary(
  config: OriginZeroConfig,
  runtimeStatus: {cacheBackend: 'valkey' | 'memory'; browserMode: string}
): Record<string, string | number | boolean> {
  return {
    environment: config.environment,
    port: config.server.port,
    databaseDriver: config.database.driver,
    cacheBackend: runtimeStatus.cacheBackend,
    valkeyConfigured: Boolean(config.valkey.url),
    cacheTtlSeconds: config.valkey.cacheTtlSeconds,
    browserMode: runtimeStatus.browserMode,
    browserServiceConfigured: Boolean(config.browserService.url),
    liveMinMemoryMb: config.browserService.minMemoryMb,
    corsOriginsCount: config.security.corsAllowedOrigins.length,
    requireApiKey: config.auth.requireApiKey,
    adminConfigured: Boolean(config.auth.adminKey),
    preloadedApiKeysCount: config.auth.apiKeys.length,
    sessionSecretSource: config.auth.sessionSecretSource,
    apiSigningSecretSource: config.auth.apiSigningSecretSource,
    requestTimeoutMs: config.request.timeoutMs,
    requestMaxBytes: config.request.maxBytes,
    requestMaxRedirects: config.request.maxRedirects,
    requestMaxConcurrency: config.request.maxConcurrency,
    researchEnabled: config.research.enabled,
    waitlistEnabled: config.growth.waitlistEnabled,
    analyticsEnabled: config.growth.analyticsEnabled,
    digestEmailsEnabled: config.growth.digestEmailsEnabled,
  };
}
