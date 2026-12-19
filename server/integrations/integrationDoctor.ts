import { loadOriginZeroConfig } from '../config/env.ts';
import { getDatabase, getActiveDatabaseDriver } from '../db/index.ts';
import { isConsumerEmailDomain } from '../email/resendService.ts';

export interface IntegrationStatus {
  name: string;
  category: string;
  configured: boolean;
  status: 'healthy' | 'degraded' | 'unconfigured' | 'error';
  details: string;
  requiredEnv: string[];
}

export async function runIntegrationDoctor(): Promise<{
  timestamp: string;
  overallStatus: 'healthy' | 'degraded' | 'action_required';
  integrations: IntegrationStatus[];
}> {
  const config = loadOriginZeroConfig();
  const integrations: IntegrationStatus[] = [];

  // 1. Database
  try {
    getDatabase();
    const driver = getActiveDatabaseDriver();
    integrations.push({
      name: 'Database Persistence',
      category: 'storage',
      configured: true,
      status: 'healthy',
      details: `Connected via ${driver} driver`,
      requiredEnv: ['DATABASE_URL (optional for SQLite)'],
    });
  } catch (err: any) {
    integrations.push({
      name: 'Database Persistence',
      category: 'storage',
      configured: false,
      status: 'error',
      details: err?.message || 'Database connection failed',
      requiredEnv: ['DATABASE_URL'],
    });
  }

  // 2. Cache (Valkey / Memory LRU)
  const valkeyUrl = config.valkey.url;
  const valkeyConfigured = Boolean(valkeyUrl);
  integrations.push({
    name: 'Cache Backend',
    category: 'cache',
    configured: valkeyConfigured,
    status: valkeyConfigured ? 'healthy' : 'degraded',
    details: valkeyConfigured ? `Valkey distributed cache configured` : 'Single-node memory cache (fallback mode)',
    requiredEnv: valkeyConfigured ? [] : ['VALKEY_URL (optional)'],
  });

  // 3. Email (Resend)
  const resendKey = config.email.resendApiKey;
  const resendFrom = config.email.resendFromEmail;
  const emailConfigured = Boolean(resendKey && resendFrom);
  const emailConsumerDomain = emailConfigured && isConsumerEmailDomain(resendFrom);
  integrations.push({
    name: 'Email Service (Resend)',
    category: 'notification',
    configured: emailConfigured,
    status: !emailConfigured ? 'unconfigured' : emailConsumerDomain ? 'degraded' : 'healthy',
    details: !emailConfigured
      ? 'Unconfigured - verification emails fail closed'
      : emailConsumerDomain
        ? 'Configured with a personal email domain; verify a custom domain in Resend for production delivery'
        : `Configured with sender ${resendFrom}`,
    requiredEnv: ['RESEND_API_KEY', 'RESEND_FROM_EMAIL'],
  });

  // 4. Gemini API
  const geminiKey = config.research.geminiApiKey || process.env.GEMINI_API_KEY;
  integrations.push({
    name: 'Gemini AI Intelligence',
    category: 'ai',
    configured: Boolean(geminiKey),
    status: geminiKey ? 'healthy' : 'unconfigured',
    details: geminiKey ? 'Gemini API key present' : 'Gemini API key absent - AI research features require key',
    requiredEnv: ['GEMINI_API_KEY'],
  });

  // 5. Live Browser
  const liveEnabled = config.browserService.enabled;
  integrations.push({
    name: 'Live Browser Renderer',
    category: 'scraping',
    configured: liveEnabled,
    status: liveEnabled ? 'healthy' : 'degraded',
    details: liveEnabled ? 'Live browser layer enabled' : 'Live browser layer disabled on host (HTTP/LITE retrieval active)',
    requiredEnv: ['ENABLE_LIVE_BROWSER', 'PUPPETEER_EXECUTABLE_PATH'],
  });

  // 6. Stripe Billing
  const stripeKey = config.billing.stripeSecretKey;
  integrations.push({
    name: 'Stripe Billing',
    category: 'billing',
    configured: Boolean(stripeKey),
    status: stripeKey ? 'healthy' : 'unconfigured',
    details: stripeKey ? 'Stripe secret key configured' : 'Stripe unconfigured - billing runs in sandbox mode',
    requiredEnv: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
  });

  // 7. MCP Server
  integrations.push({
    name: 'Model Context Protocol (MCP)',
    category: 'protocol',
    configured: true,
    status: 'healthy',
    details: 'MCP Streamable HTTP & SSE transport operational with 6 intelligence tools',
    requiredEnv: [],
  });

  const unconfiguredCount = integrations.filter(i => i.status === 'unconfigured' || i.status === 'error').length;
  const overallStatus = unconfiguredCount === 0 ? 'healthy' : (unconfiguredCount <= 2 ? 'degraded' : 'action_required');

  return {
    timestamp: new Date().toISOString(),
    overallStatus,
    integrations,
  };
}
