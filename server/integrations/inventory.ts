/**
 * Canonical types and definitions for OriginZero integrations.
 */

export type IntegrationCategory =
  | 'storage'
  | 'cache'
  | 'notification'
  | 'ai'
  | 'scraping'
  | 'billing'
  | 'protocol'
  | 'secrets';

export type IntegrationStatusLevel =
  | 'CONNECTED'
  | 'MISSING_CREDENTIALS'
  | 'INVALID_CREDENTIALS'
  | 'CONFIGURATION_ERROR'
  | 'CONNECTION_FAILED'
  | 'NOT_REQUIRED'
  | 'NOT_TESTED';

export interface IntegrationDefinition {
  id: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  requiredEnv: string[];
  optionalEnv: string[];
  isEssential: boolean;
  docUrl: string;
}

export interface IntegrationHealthResult {
  id: string;
  name: string;
  category: IntegrationCategory;
  status: IntegrationStatusLevel;
  configured: boolean;
  healthy: boolean;
  latencyMs?: number;
  message: string;
  requiredEnv: string[];
  missingEnv: string[];
  setupGuide?: string;
}

export const CANONICAL_INTEGRATIONS: IntegrationDefinition[] = [
  {
    id: 'database',
    name: 'Database Persistence (PostgreSQL / SQLite)',
    category: 'storage',
    description: 'Relational data persistence for tenants, keys, audit records, and SIR profiles.',
    requiredEnv: [],
    optionalEnv: ['ORIGINZERO_DATABASE_DRIVER', 'DATABASE_URL', 'SQL_HOST', 'SQL_DB_NAME', 'SQL_USER', 'SQL_PASSWORD'],
    isEssential: true,
    docUrl: 'https://docs.originzero.ai/database',
  },
  {
    id: 'cache',
    name: 'Distributed Caching (Valkey / Redis)',
    category: 'cache',
    description: 'Sub-millisecond GHOST layer retrieval and rate limiter caching.',
    requiredEnv: [],
    optionalEnv: ['VALKEY_URL', 'REDIS_URL', 'ORIGINZERO_CACHE_BACKEND'],
    isEssential: false,
    docUrl: 'https://valkey.io',
  },
  {
    id: 'email',
    name: 'Transactional Email (Resend)',
    category: 'notification',
    description: 'Delivers email verification tokens, security alerts, and reset links.',
    requiredEnv: ['RESEND_API_KEY', 'RESEND_FROM_EMAIL'],
    optionalEnv: ['RESEND_REPLY_TO'],
    isEssential: true,
    docUrl: 'https://resend.com/docs',
  },
  {
    id: 'gemini',
    name: 'AI Intelligence (Google Gemini)',
    category: 'ai',
    description: 'Powers deep research query planning and multi-source synthesis.',
    requiredEnv: ['GEMINI_API_KEY'],
    optionalEnv: ['ORIGINZERO_RESEARCH_ENABLED', 'ORIGINZERO_RESEARCH_MODEL'],
    isEssential: false,
    docUrl: 'https://ai.google.dev',
  },
  {
    id: 'live_browser',
    name: 'Live Headless Browser (Playwright / Chromium)',
    category: 'scraping',
    description: 'Renders dynamic client-side JS websites in the LIVE tier.',
    requiredEnv: [],
    optionalEnv: ['ENABLE_LIVE_BROWSER', 'PUPPETEER_EXECUTABLE_PATH', 'BROWSER_SERVICE_URL', 'BROWSER_SERVICE_TOKEN'],
    isEssential: false,
    docUrl: 'https://playwright.dev',
  },
  {
    id: 'stripe',
    name: 'Usage Billing & Subscriptions (Stripe)',
    category: 'billing',
    description: 'Handles customer subscription billing and usage credit top-ups.',
    requiredEnv: ['STRIPE_SECRET_KEY'],
    optionalEnv: ['STRIPE_WEBHOOK_SECRET', 'ORIGINZERO_APP_PUBLIC_URL'],
    isEssential: false,
    docUrl: 'https://stripe.com/docs',
  },
  {
    id: 'mcp',
    name: 'Model Context Protocol (MCP Server)',
    category: 'protocol',
    description: 'Streamable HTTP & SSE transport exposing 6 core intelligence tools to agents.',
    requiredEnv: [],
    optionalEnv: [],
    isEssential: true,
    docUrl: 'https://modelcontextprotocol.io',
  },
  {
    id: 'infisical',
    name: 'Cloud Secrets Injection (Infisical)',
    category: 'secrets',
    description: 'Centralized environment and secrets management without local config drift.',
    requiredEnv: ['INFISICAL_CLIENT_ID', 'INFISICAL_CLIENT_SECRET', 'INFISICAL_PROJECT_ID'],
    optionalEnv: ['INFISICAL_ENV', 'INFISICAL_SITE_URL'],
    isEssential: false,
    docUrl: 'https://infisical.com/docs',
  },
];
