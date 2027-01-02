import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request} from 'express';
import {
  ConfigurationError,
  getSanitizedConfigSummary,
  loadOriginZeroConfig,
  resolveServerPort,
  type OriginZeroConfig,
} from './server/config/env.ts';
import {IntelligenceEngine, mapRetrievalErrorToHttp} from './server/intelligence/routerEngine.ts';
import {installGhostRetrieveHook} from './server/memory/installGhostRetrieveHook.ts';
import {
  formatPrometheusMetrics,
  logStructured,
  reportServerError,
  setIngestionQueueMetricsProvider,
  telemetryStore,
} from './server/observability/telemetry.ts';
import {
  fireAndForgetFunnelEvent,
  getFunnelSummary,
} from './server/observability/activationFunnel.ts';
import {emitWeeklyOpsDigest} from './server/observability/opsDigest.ts';
import {
  classifyAuthModeToLane,
  LaneSaturatedError,
  WorkloadLaneController,
} from './server/reliability/workloadLanes.ts';
import {AuthRegistry, createAuthMiddleware} from './server/security/auth.ts';
import {TenantRateLimiter} from './server/security/rateLimiter.ts';
import {isConsumerEmailDomain, ResendEmailService} from './server/email/resendService.ts';
import {
  BrowserActionsRequestSchema,
  CacheInvalidateSchema,
  CreateApiKeySchema,
  EmailTestRequestSchema,
  RetrieveRequestSchema,
  type TenantContext,
  WaitlistRequestSchema,
} from './server/types.ts';
import {
  assertAuthMode,
  CustomerAuthService,
  type DispatchTokenHookPayload,
  requireOrgRole,
  requireVerifiedEmail,
} from './server/security/customerAuth.ts';
import {
  checkApiKeyAllowance,
  checkRetrievalAllowance,
} from './server/billing/billingService.ts';
import {createBillingWebhookHandler, createSaasRouter} from './server/routes/saasRoutes.ts';
import {createGrowthRouter} from './server/routes/growthRoutes.ts';
import {NotificationService} from './server/email/notificationService.ts';
import {WaitlistReferralService} from './server/growth/waitlistReferralService.ts';
import {fireAndForgetAnalyticsEvent, recordAnalyticsEvent} from './server/analytics/analyticsStore.ts';
import {
  checkDatabaseHealthAsync,
  createDatabaseBackup,
} from './server/db/maintenance.ts';
import {
  closeDatabase,
  getActiveDatabaseDriver,
  getDatabase,
  initializeDatabase,
} from './server/db/index.ts';
import {createRegistryRouter} from './server/registry/routes.ts';
import {createBenchmarkRouter} from './server/benchmark/routes.ts';
import {createIntegrationRoutes} from './server/routes/integrationRoutes.ts';
import {createDiscoveryRouter} from './server/routes/discoveryRoutes.ts';
import {SourceIntelligenceRegistry} from './server/registry/service.ts';
import {createOriginZeroMcpServer} from './server/mcp/mcpServer.ts';
import {GeminiAnswerModel} from './server/research/geminiAnswerModel.ts';
import {
  type AnswerModel,
  ResearchError,
  ResearchRequestSchema,
  runResearch,
} from './server/research/researchService.ts';
import {TemporalIntelligenceService} from './server/temporal/snapshotService.ts';
import {TemporalMonitorScheduler} from './server/temporal/monitorScheduler.ts';
import {createTemporalRouter} from './server/temporal/routes.ts';
import {RawVaultService} from './server/model-intelligence/vault/vaultService.ts';
import {createRawVaultRouter} from './server/model-intelligence/vault/routes.ts';
import type {RawVaultConfig} from './server/model-intelligence/vault/types.ts';
import {ExtractionService} from './server/model-intelligence/extraction/extractionService.ts';
import {createExtractionRouter} from './server/model-intelligence/extraction/routes.ts';
import {RetrievalStore} from './server/model-intelligence/retrieval/retrievalStore.ts';
import {EmbeddingService} from './server/model-intelligence/embeddings/embeddingService.ts';
import {KnowledgeGraphEngine} from './server/model-intelligence/knowledge-graph/knowledgeGraphEngine.ts';
import {EvidenceService} from './server/model-intelligence/evidence/evidenceService.ts';
import {KeywordRetriever} from './server/model-intelligence/retrieval/keywordRetriever.ts';
import {SemanticRetriever} from './server/model-intelligence/retrieval/semanticRetriever.ts';
import {StructuredRetriever} from './server/model-intelligence/retrieval/structuredRetriever.ts';
import {HybridRetriever} from './server/model-intelligence/retrieval/hybridRetriever.ts';
import {RetrievalService} from './server/model-intelligence/retrieval/retrievalService.ts';
import {IndexingService} from './server/model-intelligence/indexing/indexingService.ts';
import {RetrievalEvaluationService} from './server/model-intelligence/evaluation/evaluationService.ts';
import {createRetrievalRouter} from './server/model-intelligence/retrieval/routes.ts';
import {SpacesService} from './server/model-intelligence/spaces/spacesService.ts';
import {createSpacesRouter} from './server/model-intelligence/spaces/routes.ts';
import {OnboardingStore} from './server/model-intelligence/onboarding/onboardingStore.ts';
import {createOnboardingRouter} from './server/model-intelligence/onboarding/routes.ts';
import {CredentialVault} from './server/model-intelligence/models/credentialVault.ts';
import {ModelsStore} from './server/model-intelligence/models/modelsStore.ts';
import {ModelsService} from './server/model-intelligence/models/modelsService.ts';
import {createModelsRouter} from './server/model-intelligence/models/routes.ts';
import {WorkspaceStore} from './server/model-intelligence/workspace/workspaceStore.ts';
import {WorkspaceService} from './server/model-intelligence/workspace/workspaceService.ts';
import {createWorkspaceRouter} from './server/model-intelligence/workspace/routes.ts';
import {DatasetStore} from './server/model-intelligence/datasets/datasetStore.ts';
import {DatasetService} from './server/model-intelligence/datasets/datasetService.ts';
import {createDatasetsRouter} from './server/model-intelligence/datasets/routes.ts';
import {EvaluationStore} from './server/model-intelligence/evaluation/evaluationStore.ts';
import {EvaluationService} from './server/model-intelligence/evaluation/evaluationService.ts';
import {createEvaluationRouter} from './server/model-intelligence/evaluation/routes.ts';
import {FinetuningStore} from './server/model-intelligence/finetuning/finetuningStore.ts';
import {FinetuningService} from './server/model-intelligence/finetuning/finetuningService.ts';
import {createFinetuningRouter} from './server/model-intelligence/finetuning/routes.ts';
import {pythonServiceClient} from './server/python/pythonClient.ts';
import {DistillationStore} from './server/model-intelligence/distillation/store.ts';
import {DistillationService} from './server/model-intelligence/distillation/service.ts';
import {createDistillationRouter} from './server/model-intelligence/distillation/routes.ts';
import {WatchService} from './server/fact-stream/watchService.ts';
import {createWatchRouter} from './server/fact-stream/routes.ts';
import {
  getNoProviderModeDegradedFeatures,
  isMcpExtendedToolsEnabled,
  isNoProviderMode,
} from './server/model-intelligence/noProviderMode.ts';

import {ConnectorStore} from './server/model-intelligence/connectors/connectorStore.ts';
import {ConnectorRegistry} from './server/model-intelligence/connectors/connectorRegistry.ts';
import {ConnectorPermissionMapper} from './server/model-intelligence/connectors/permissionMapper.ts';
import {ConnectorIngestionPipeline} from './server/model-intelligence/connectors/ingestionPipeline.ts';
import {ConnectorService} from './server/model-intelligence/connectors/connectorService.ts';
import {ConnectorScheduler} from './server/model-intelligence/connectors/connectorScheduler.ts';
import {
  createConnectorOAuthCallbackRouter,
  createConnectorsRouter,
  createConnectorWebhookRouter,
} from './server/model-intelligence/connectors/routes.ts';
import {ObservabilityStore} from './server/model-intelligence/observability/observabilityStore.ts';
import {ObservabilityService} from './server/model-intelligence/observability/observabilityService.ts';
import {FreshnessDriftEngine} from './server/model-intelligence/observability/freshnessDriftEngine.ts';
import {ModelPerformanceEngine} from './server/model-intelligence/observability/modelPerformanceEngine.ts';
import {DiagnosticsEngine} from './server/model-intelligence/observability/diagnosticsEngine.ts';
import {AlertingService} from './server/model-intelligence/observability/alertingService.ts';
import {MonitoringScheduler} from './server/model-intelligence/observability/monitoringScheduler.ts';
import {
  createAlertsRouter,
  createDiagnosticsRouter,
  createMonitoringRouter,
  createObservabilityRouter,
} from './server/model-intelligence/observability/routes.ts';
import {BackupService} from './server/model-intelligence/operations/backupService.ts';
import {ReadinessService} from './server/model-intelligence/operations/readinessService.ts';
import {createCommercialRouter} from './server/model-intelligence/commercial/routes.ts';
import {createCommercialServices} from './server/bootstrap/commercial.ts';
import {createGieMountedRouter} from './server/bootstrap/gie.ts';
import {isGieEnabled} from './server/global-intelligence/config.ts';
import {
  createIngestionJobsRouter,
  IngestionQueueService,
  isAsyncIngestEnabled,
  resolveValkeyConnectionUrl,
  setActiveIngestionQueueService,
  type IngestionQueueLike,
} from './server/model-intelligence/ingestion/queue.ts';
import {
  resolveVectorStoreStack,
  type PgVectorStore,
  type VectorStoreStack,
} from './server/model-intelligence/retrieval/vectorStore.ts';


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = fs.existsSync(path.resolve(__dirname, 'dist'))
  ? __dirname
  : path.resolve(__dirname, '..');

type RequestWithTenant = Request & {tenant?: TenantContext};

export async function createOriginZeroApp(options: {
  config?: OriginZeroConfig;
  allowLoopbackForTests?: boolean;
  skipVite?: boolean;
  enableRegistryScheduler?: boolean;
  enableTemporalScheduler?: boolean;
  onDispatchAuthToken?: (payload: DispatchTokenHookPayload) => void;
  researchAnswerModel?: AnswerModel;
  rawVaultConfig?: RawVaultConfig;
  backupDir?: string;
  asyncIngestQueueOverride?: IngestionQueueLike;
  enableAsyncIngestWorker?: boolean;
  asyncIngestEnabledOverride?: boolean;
  pgVectorStoreOverride?: PgVectorStore;
} = {}) {
  const config = options.config ?? loadOriginZeroConfig();
  if (config.research.enabled && !config.research.geminiApiKey && !options.researchAnswerModel) {
    throw new ConfigurationError('ORIGINZERO_RESEARCH_ENABLED=true requires GEMINI_API_KEY.');
  }
  const researchModel: AnswerModel | null = config.research.enabled
    ? (options.researchAnswerModel ?? new GeminiAnswerModel(config.research.geminiApiKey!, config.research.model))
    : null;
  if (config.isProduction && config.auth.adminKey && config.auth.adminKey.trim().length < 16) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_ADMIN_KEY must be at least 16 characters in production mode.'
    );
  }
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.security.trustProxy);

  // Baseline HTTP security headers (iframe-friendly for AI Studio preview)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (config.isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  // Strict CORS allowlist on /api/* (never wildcard on authenticated API endpoints)
  const allowedCorsOrigins = new Set(config.security.corsAllowedOrigins);
  if (config.billing.appPublicUrl) {
    try {
      allowedCorsOrigins.add(new URL(config.billing.appPublicUrl).origin);
    } catch {}
  }
  app.use('/api', (req, res, next) => {
    const reqOrigin = req.header('origin');
    if (!reqOrigin) {
      return next();
    }

    res.setHeader('Vary', 'Origin');
    let parsedOrigin: string | null = null;
    let hostFromParsed = '';
    try {
      const parsedUrl = new URL(reqOrigin);
      parsedOrigin = parsedUrl.origin;
      hostFromParsed = parsedUrl.host.toLowerCase();
    } catch {
      parsedOrigin = null;
    }

    const rawHost = (req.header('host') || '').split(',')[0].trim();
    const safeHost = /^[a-z0-9.\[\]-]+(:\d+)?$/i.test(rawHost) ? rawHost : '';
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const selfOrigin = safeHost ? `${proto}://${safeHost}` : null;
    const isSameHost = Boolean(
      parsedOrigin &&
        safeHost &&
        (parsedOrigin === selfOrigin ||
          parsedOrigin === `https://${safeHost}` ||
          parsedOrigin === `http://${safeHost}` ||
          hostFromParsed === safeHost.toLowerCase())
    );
    const isExplicitlyAllowed = Boolean(parsedOrigin && allowedCorsOrigins.has(parsedOrigin));

    if (isExplicitlyAllowed || isSameHost) {
      res.setHeader('Access-Control-Allow-Origin', parsedOrigin!);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-API-Key, X-OriginZero-Preview, X-CSRF-Token, X-Customer-Session, X-File-Name, X-Project-Id, X-Vault-Metadata'
      );
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      return next();
    }

    if (req.method === 'OPTIONS') {
      return res.status(403).json({
        error: 'Origin not allowed by CORS policy.',
        code: 'CORS_FORBIDDEN',
      });
    }
    return next();
  });

  // CORS support for /mcp endpoint
  app.use('/mcp', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-API-Key, Mcp-Session-Id, Mcp-Protocol-Version, Accept'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Mcp-Session-Id, Mcp-Protocol-Version'
    );
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // Raw-body Stripe-compatible webhook signature verification BEFORE express.json()
  app.post(
    '/api/webhooks/billing',
    express.raw({type: 'application/json', limit: '256kb'}),
    createBillingWebhookHandler(config)
  );

  // Raw-body Universal Connector HMAC webhook verification BEFORE express.json()
  let connectorWebhookRouter: express.Router | null = null;
  app.use('/api/model-intelligence/connectors', (req, res, next) => {
    if (req.method === 'POST' && /^\/[^/]+\/webhooks\/?$/.test(req.path) && connectorWebhookRouter) {
      return connectorWebhookRouter(req, res, next);
    }
    return next();
  });

  // Raw-body Commercial PSP webhook verification (Stripe, Paddle, Manual Invoice) BEFORE express.json()
  const {
    commercialStore,
    meteringService,
    pricingEngine,
    paymentRouter,
    quotaEngine,
    onboardingService,
    webhookRouter: commercialWebhookRouter,
  } = createCommercialServices(config);
  app.use('/api/commercial/webhooks', commercialWebhookRouter);


  app.use(express.json({limit: '64kb'}));
  app.use((err: unknown, _req: Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as {status?: number}).status === 400) {
      return res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
    }
    return next(err);
  });

  const emailService = new ResendEmailService(config);
  const authRegistry = new AuthRegistry(config.auth);
  await authRegistry.init();
  const customerAuth = new CustomerAuthService({
    config,
    emailService,
    onDispatchToken: options.onDispatchAuthToken,
  });
  const workloadLanes = new WorkloadLaneController(config.workloadIsolation);
  const tenantRateLimiter = new TenantRateLimiter(
    config.auth.tenantRateLimitPerMin,
    60_000,
    {
      valkeyUrl: config.valkey.url,
      valkeyEnabled: config.valkey.rateLimitEnabled,
    }
  );
  const waitlistRateLimiter = new TenantRateLimiter(10, 60_000, {
    valkeyUrl: config.valkey.url,
    valkeyEnabled: config.valkey.rateLimitEnabled,
    keyPrefix: 'oz:waitlistlimit:',
  });

  // Privacy-safe HTTP status counter & activation funnel observer (no content, URLs, or PII)
  app.use((req, res, next) => {
    res.on('finish', () => {
      telemetryStore.recordHttpResponse(res.statusCode);
      if (res.statusCode === 429) {
        telemetryStore.recordGuardTrigger('rate_limited');
      }
      if (res.statusCode >= 200 && res.statusCode < 300 && req.method === 'POST') {
        const tenant = (req as RequestWithTenant).tenant;
        const tenantScope = tenant?.orgId || tenant?.tenantId;
        const pathName = (req.originalUrl || req.path).split('?')[0];
        if (tenantScope) {
          const analyticsOn = config.growth.analyticsEnabled;
          if (pathName === '/api/keys') {
            fireAndForgetFunnelEvent(tenantScope, 'first_api_key');
            fireAndForgetAnalyticsEvent(tenantScope, 'api_key_created', {}, analyticsOn);
          } else if (pathName === '/api/watches' || pathName.startsWith('/api/fact-stream/watches')) {
            fireAndForgetFunnelEvent(tenantScope, 'first_watch');
          } else if (pathName === '/api/model-intelligence/datasets') {
            fireAndForgetFunnelEvent(tenantScope, 'first_dataset');
          } else if (
            pathName === '/api/model-intelligence/vault/artifacts' ||
            pathName === '/api/model-intelligence/vault/upload' ||
            pathName === '/api/model-intelligence/vault/files'
          ) {
            fireAndForgetAnalyticsEvent(tenantScope, 'first_document', {}, analyticsOn);
          } else if (pathName === '/api/model-intelligence/spaces') {
            fireAndForgetAnalyticsEvent(tenantScope, 'first_space', {}, analyticsOn);
          } else if (
            pathName === '/api/model-intelligence/retrieval/search' ||
            pathName.startsWith('/api/model-intelligence/retrieval/search/')
          ) {
            fireAndForgetAnalyticsEvent(tenantScope, 'first_search', {}, analyticsOn);
          } else if (pathName === '/api/model-intelligence/onboarding/dismiss') {
            fireAndForgetAnalyticsEvent(tenantScope, 'checklist_dismissed', {}, analyticsOn);
          } else if (
            pathName === '/api/model-intelligence/finetuning/jobs' ||
            pathName.includes('/training/jobs')
          ) {
            fireAndForgetFunnelEvent(tenantScope, 'first_finetune');
            fireAndForgetAnalyticsEvent(tenantScope, 'first_finetune_job', {}, analyticsOn);
          }
        }
      }
    });
    next();
  });
  const registry = new SourceIntelligenceRegistry({
    enabled: process.env.ORIGINZERO_REGISTRY_ENABLED !== 'false',
    schedulerEnabled: Boolean(options.enableRegistryScheduler),
    ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
  });
  const engine = new IntelligenceEngine({config, registry});
  await engine.init();
  installGhostRetrieveHook(engine);
  const requireTenantAuth = createAuthMiddleware(authRegistry, {
    allowAnonymousPreviewFallback: config.auth.allowAnonymousPreviewFallback,
    customerAuth,
  });
  const requireRegistryAuth = createAuthMiddleware(authRegistry, {
    allowAnonymousPreviewFallback: false,
    customerAuth,
  });

  const verifiedEmailGuard = requireVerifiedEmail(config);

  const enforceTenantRateLimit: express.RequestHandler = async (req, res, next) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const tenantScope = tenant.orgId || tenant.tenantId;
    const rate = await tenantRateLimiter.checkAsync(tenantScope);
    res.set('X-RateLimit-Limit', String(rate.limit));
    res.set('X-RateLimit-Remaining', String(rate.remaining));
    res.set('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Tenant rate limit exceeded. Retry after the reset window.',
        code: 'RATE_LIMITED',
        retryable: true,
      });
    }
    return next();
  };

  const enforceRetrievalQuotaAndRateLimit: express.RequestHandler = async (req, res, next) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const tenantScope = tenant.orgId || tenant.tenantId;
    const quota = await checkRetrievalAllowance(tenantScope);
    if (!quota.allowed) {
      return res.status(402).json({
        error: quota.reason || 'Monthly quota reached.',
        code: 'QUOTA_EXCEEDED',
        retryable: false,
      });
    }
    return enforceTenantRateLimit(req, res, next);
  };

  const enforceVerifiedRetrievalAndQuota: express.RequestHandler = (req, res, next) => {
    return verifiedEmailGuard(req, res, (err?: unknown) => {
      if (err) return next(err);
      return enforceRetrievalQuotaAndRateLimit(req, res, next);
    });
  };

  // Ethical AI Agent Discovery Layer (machine-readable docs, OpenAPI 3.1, agents.json, MCP descriptor, sitemap, robots, audit API)
  app.use(
    createDiscoveryRouter({
      configuredPublicUrl: config.billing.appPublicUrl,
      geminiApiKey: config.research.geminiApiKey,
      geminiModel: config.research.model,
      requireAuthForLiveEval: requireTenantAuth,
      getRuntimeState: () => ({
        mcpEnabled: true,
        researchEnabled: Boolean(researchModel),
        liveBrowserEnabled: engine.browserRenderer.mode !== 'disabled',
        liveDisabledReason:
          engine.browserRenderer.mode === 'disabled'
            ? engine.browserRenderer.disabledReasonCode ?? null
            : null,
        databaseDriver: getActiveDatabaseDriver(),
        cacheBackend: engine.ghost.getBackendMode(),
        emailConfigured: Boolean(config.email.resendApiKey && config.email.resendFromEmail),
      }),
    })
  );

  // Missing Dashboard JSON routes
  app.get('/api/organizations', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    try {
      const orgs = await getDatabase().listOrganizationsForUser(tenant.tenantId);
      return res.json({organizations: orgs});
    } catch {
      return res.json({organizations: []});
    }
  });

  app.get('/api/sir/domains', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    try {
      const tenantScope = tenant.orgId || tenant.tenantId;
      const domains = await getDatabase().listSirDomainProfiles(tenantScope, 50);
      return res.json({domains});
    } catch {
      return res.json({domains: []});
    }
  });



  const getStudioCapabilities = () => ({
    litellm: process.env.LITELLM_ENABLED?.trim().toLowerCase() === 'true',
    llamafactory: process.env.LLAMAFACTORY_ENABLED?.trim().toLowerCase() === 'true',
    syntheticData: process.env.SYNTHETIC_DATA_ENABLED?.trim().toLowerCase() === 'true',
    comparisonEval: process.env.COMPARISON_EVAL_ENABLED?.trim().toLowerCase() === 'true',
    finetuning: process.env.ORIGINZERO_FINETUNING_ENABLED?.trim().toLowerCase() === 'true',
    localFinetuning:
      process.env.ORIGINZERO_LOCAL_FINETUNING_ENABLED?.trim().toLowerCase() === 'true' &&
      process.env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() === 'true',
    factStream: process.env.ORIGINZERO_FACT_STREAM_ENABLED?.trim().toLowerCase() === 'true',
    watchScheduler: process.env.ORIGINZERO_WATCH_SCHEDULER_ENABLED?.trim().toLowerCase() === 'true',
    datasetLineage: process.env.ORIGINZERO_DATASET_LINEAGE_ENABLED?.trim().toLowerCase() === 'true',
    driftTriggers: process.env.ORIGINZERO_DRIFT_TRIGGERS_ENABLED?.trim().toLowerCase() === 'true',
    distillation: process.env.ORIGINZERO_DISTILLATION_ENABLED?.trim().toLowerCase() === 'true',
    datasetFreshness: process.env.ORIGINZERO_DATASET_FRESHNESS?.trim().toLowerCase() === 'true',
    licenseTracking: process.env.ORIGINZERO_LICENSE_TRACKING?.trim().toLowerCase() === 'true',
    verifiedDatasets: process.env.ORIGINZERO_VERIFIED_DATASETS?.trim().toLowerCase() === 'true',
    modelDiscovery:
      process.env.ORIGINZERO_MODEL_DISCOVERY?.trim().toLowerCase() === 'true' &&
      process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS?.trim().toLowerCase() === 'true',
    gie: isGieEnabled(),
    noProviderMode: isNoProviderMode(),
    mcpExtendedTools: isMcpExtendedToolsEnabled(),
    degradedFeatures: getNoProviderModeDegradedFeatures(),
  });

  app.get('/api/studio/capabilities', (_req, res) => {
    res.json(getStudioCapabilities());
  });

  app.get('/api/health', (_req, res) => {
    const cacheBackend = engine.ghost.getBackendMode();
    const browserMode = engine.browserRenderer.mode;
    res.json({
      status: 'ok',
      engine: 'originzero-v2',
      environment: config.environment,
      databaseDriver: getActiveDatabaseDriver(),
      cacheBackend,
      browserMode,
      layers: {
        ghost: 'operational',
        lite: 'operational',
        edge: 'operational',
        live: browserMode === 'disabled' ? 'disabled' : 'operational',
      },
      ...(browserMode === 'disabled' ? {liveDisabledReason: engine.browserRenderer.disabledReasonCode} : {}),
      research: researchModel ? 'enabled' : 'disabled',
      studioCapabilities: getStudioCapabilities(),
      auth: {
        requireApiKey: config.auth.requireApiKey,
        adminConfigured: authRegistry.hasAdminConfigured(),
      },
      lanes: workloadLanes.getSnapshot(),
    });
  });

  let ingestionQueueRef: IngestionQueueService | null = null;
  let vectorStoreStackRef: VectorStoreStack | null = null;

  app.get('/api/ready', async (_req, res) => {
    const dbHealth = await checkDatabaseHealthAsync().catch((err: unknown) => ({
      healthy: false,
      error: err instanceof Error ? err.message : 'Database check failed',
    }));
    const driver = getActiveDatabaseDriver();
    const cacheBackend = engine.ghost.getBackendMode();
    const browserMode = engine.browserRenderer.mode;
    const warnings: string[] = [];

    if (config.isProduction && driver === 'sqlite') {
      warnings.push('Using SQLite in production restricts deployment to a single instance.');
    }
    if (config.isProduction && cacheBackend !== 'valkey') {
      warnings.push('Using in-memory cache in production; configure VALKEY_URL for horizontal scaling.');
    }
    if (config.auth.sessionSecretSource === 'generated_ephemeral') {
      warnings.push('ORIGINZERO_SESSION_SECRET is ephemeral; set a persistent secret across restarts.');
    }
    if (!authRegistry.hasAdminConfigured()) {
      warnings.push('ORIGINZERO_ADMIN_KEY is unset; admin routes (/metrics, /api/db/backup) fail closed.');
    }
    if (!config.email.resendApiKey || !config.email.resendFromEmail) {
      warnings.push('Transactional email (Resend) is unconfigured; verification emails fail closed.');
    } else if (isConsumerEmailDomain(config.email.resendFromEmail)) {
      warnings.push('RESEND_FROM_EMAIL uses a personal mailbox domain; verify a custom domain before production launch.');
    }
    if (!config.billing.stripeSecretKey || !config.billing.stripeWebhookSecret) {
      warnings.push('Stripe billing credentials are unset; billing runs in sandbox ledger mode.');
    }
    if (isAsyncIngestEnabled(process.env) && !resolveValkeyConnectionUrl(process.env)) {
      warnings.push(
        'ORIGINZERO_ASYNC_INGEST=true requires VALKEY_URL; async ingestion queue is disabled and synchronous upload fallback is active.'
      );
    }
    if (ingestionQueueRef?.isActive()) {
      const counts = await ingestionQueueRef.getJobCounts();
      if (counts && counts.failed > 0) {
        warnings.push(
          `${counts.failed} ingestion job${counts.failed === 1 ? ' has' : 's have'} failed; inspect ingestion_jobs table.`
        );
      }
    }
    if (vectorStoreStackRef?.fallbackActive) {
      const reason = vectorStoreStackRef.getFallbackReason();
      warnings.push(
        reason
          ? `ORIGINZERO_VECTOR_STORE=pgvector fallback active: ${reason}`
          : 'ORIGINZERO_VECTOR_STORE=pgvector is unavailable; legacy vector store fallback is active.'
      );
    }

    let localFinetuningSidecar: {enabled: boolean; reachable: boolean; note?: string} | undefined;
    if (process.env.ORIGINZERO_LOCAL_FINETUNING_ENABLED?.trim().toLowerCase() === 'true') {
      if (process.env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() !== 'true') {
        localFinetuningSidecar = {
          enabled: true,
          reachable: false,
          note: 'PYTHON_SERVICE_ENABLED is not true.',
        };
        warnings.push(
          'ORIGINZERO_LOCAL_FINETUNING_ENABLED=true requires PYTHON_SERVICE_ENABLED=true and a running python-engine sidecar.'
        );
      } else if (!pythonServiceClient.isConfiguredAndEnabled()) {
        localFinetuningSidecar = {
          enabled: true,
          reachable: false,
          note: 'PYTHON_SERVICE_URL or PYTHON_SERVICE_TOKEN is unset.',
        };
        warnings.push(
          'ORIGINZERO_LOCAL_FINETUNING_ENABLED=true but python-engine sidecar URL or token is unconfigured.'
        );
      } else {
        const pyHealthy = await pythonServiceClient.checkHealth(false).catch(() => false);
        localFinetuningSidecar = {enabled: true, reachable: pyHealthy};
        if (!pyHealthy) {
          warnings.push(
            'Local fine-tuning sidecar (python-engine) is enabled but currently unreachable.'
          );
        }
      }
    }

    const ready = dbHealth.healthy;
    return res.status(ready ? 200 : 503).json({
      ready,
      environment: config.environment,
      database: {ok: dbHealth.healthy, driver},
      cacheBackend,
      browserMode,
      ...(localFinetuningSidecar ? {localFinetuningSidecar} : {}),
      warnings,
    });
  });

  app.get(['/metrics', '/api/metrics/prometheus'], (req, res) => {
    const configuredAdminKey = config.auth.adminKey?.trim() || '';
    if (!configuredAdminKey) {
      return res.status(403).json({
        error: 'Metrics endpoint disabled until ORIGINZERO_ADMIN_KEY is configured.',
        code: 'ADMIN_NOT_CONFIGURED',
      });
    }
    const authHeader = req.header('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerKey = (req.header('x-admin-key') || bearer).trim();
    const a = Buffer.from(headerKey);
    const b = Buffer.from(configuredAdminKey);
    if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({
        error: 'Valid admin key required in Authorization Bearer or X-Admin-Key header.',
        code: 'UNAUTHORIZED',
      });
    }
    res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    return res.send(formatPrometheusMetrics());
  });

  app.get('/api/admin/activation', async (req, res, next) => {
    try {
      const configuredAdminKey = config.auth.adminKey?.trim() || '';
      if (!configuredAdminKey) {
        return res.status(403).json({
          error: 'Activation endpoint disabled until ORIGINZERO_ADMIN_KEY is configured.',
          code: 'ADMIN_NOT_CONFIGURED',
        });
      }
      const authHeader = req.header('authorization') || '';
      const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const headerKey = (req.header('x-admin-key') || bearer).trim();
      const a = Buffer.from(headerKey);
      const b = Buffer.from(configuredAdminKey);
      if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({
          error: 'Valid admin key required in Authorization Bearer or X-Admin-Key header.',
          code: 'UNAUTHORIZED',
        });
      }
      const summary = await getDatabase().getActivationSummary();
      res.set('Cache-Control', 'no-store');
      return res.status(200).json(summary);
    } catch (err) {
      return next(err);
    }
  });

  const requireAdminKeyOrPlatformAdmin: express.RequestHandler = async (req, res, next) => {
    const configuredAdminKey = config.auth.adminKey?.trim() || '';
    const authHeader = req.header('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerKey = (req.header('x-admin-key') || bearer).trim();

    if (configuredAdminKey && headerKey) {
      const a = Buffer.from(headerKey);
      const b = Buffer.from(configuredAdminKey);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return next();
      }
    }

    // Check customer session role if present
    try {
      const sessionCtx = await customerAuth.resolveCustomerSessionFromRequest(req);
      if (sessionCtx?.userId) {
        const user = await getDatabase().getUserById(sessionCtx.userId);
        if (user && (user.role === 'admin' || user.role === 'platform_admin' || user.role === 'superadmin')) {
          return next();
        }
        return res.status(403).json({
          error: 'Forbidden: platform administrator privileges required.',
          code: 'FORBIDDEN',
        });
      }
    } catch {
      // fall through to 401/403
    }

    if (!configuredAdminKey) {
      return res.status(403).json({
        error: 'Admin endpoints disabled until ORIGINZERO_ADMIN_KEY is configured.',
        code: 'ADMIN_NOT_CONFIGURED',
      });
    }

    return res.status(403).json({
      error: 'Forbidden: valid admin key or platform admin session required.',
      code: 'FORBIDDEN',
    });
  };

  app.get('/api/console/funnel', requireAdminKeyOrPlatformAdmin, async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.json(await getFunnelSummary('console'));
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/studio/funnel', requireAdminKeyOrPlatformAdmin, async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.json(await getFunnelSummary('studio'));
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/error-budget', requireAdminKeyOrPlatformAdmin, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.json({
      ...telemetryStore.getErrorBudgetSnapshot(),
      lanes: workloadLanes.getSnapshot(),
    });
  });

  app.post('/api/admin/ops-digest/run', requireAdminKeyOrPlatformAdmin, async (_req, res, next) => {
    try {
      const enabled = process.env.ORIGINZERO_OPS_DIGEST_ENABLED?.trim().toLowerCase() === 'true';
      const outcome = await emitWeeklyOpsDigest({
        enabled,
        emailService,
        recipientEmail: process.env.ORIGINZERO_OPS_DIGEST_EMAIL || null,
      });
      res.set('Cache-Control', 'no-store');
      return res.json(outcome);
    } catch (err) {
      return next(err);
    }
  });

  // Issues an isolated, short-lived preview session token for interactive browser users.
  app.post('/api/auth/session', async (req, res, next) => {
    try {
      const rate = await customerAuth.checkAuthRateLimit(`preview:${req.ip || 'local'}`);
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Too many preview session requests. Retry after 60 seconds.',
          code: 'RATE_LIMITED',
        });
      }
      if (!config.auth.allowPreviewAuth) {
        return res.status(403).json({
          error: 'Interactive preview sessions are disabled in this environment.',
          code: 'PREVIEW_AUTH_DISABLED',
        });
      }
      if (config.auth.requireApiKey) {
        return res.status(403).json({
          error: 'Preview sessions are disabled when ORIGINZERO_REQUIRE_API_KEY=true.',
          code: 'FORBIDDEN',
        });
      }
      const session = authRegistry.issuePreviewSessionToken();
      return res.status(201).json(session);
    } catch (err) {
      return next(err);
    }
  });

  // Issues a scoped tenant API key.
  // Signed-in workspace customers (customer_session) can mint keys scoped to their own org/project;
  // raw external callers require admin_key when admin is configured or in production.
  app.post(
    '/api/keys',
    requireTenantAuth,
    enforceTenantRateLimit,
    assertAuthMode(['customer_session', 'preview_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant;
      const isCustomerSession = tenant?.authMode === 'customer_session' && Boolean(tenant.orgId);

      if (!isCustomerSession) {
        if (config.isProduction || authRegistry.hasAdminConfigured()) {
          if (!authRegistry.hasAdminConfigured()) {
            return res.status(403).json({
              error: 'Admin API key is not configured on this server.',
              code: 'FORBIDDEN',
            });
          }
          if (tenant?.authMode !== 'admin_key') {
            return res.status(403).json({
              error: 'Admin API key required to mint new tenant keys.',
              code: 'FORBIDDEN',
            });
          }
        } else if (!tenant || (tenant.authMode !== 'preview_session' && tenant.authMode !== 'admin_key')) {
          return res.status(403).json({
            error: 'Authentication required to create API keys.',
            code: 'FORBIDDEN',
          });
        }
      }

    const parsed = CreateApiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid key request.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (tenant?.authMode === 'preview_session') {
      if (!config.auth.allowPreviewAuth) {
        return res.status(403).json({
          error: 'Preview session key minting is disabled in this environment.',
          code: 'FORBIDDEN',
        });
      }
      if ((parsed.data.environment ?? 'production') === 'production') {
        return res.status(403).json({
          error: 'Preview sessions cannot mint production (oz_live_) API keys.',
          code: 'FORBIDDEN',
        });
      }
    }

    const orgId = isCustomerSession ? tenant!.orgId! : null;
    let projectId = parsed.data.projectId?.trim() || null;
    let environment = parsed.data.environment ?? 'production';
    const db = getDatabase();

    if (isCustomerSession && orgId) {
      const allowance = await checkApiKeyAllowance(orgId);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.reason,
          code: 'PLAN_LIMIT_REACHED',
        });
      }
      if (projectId) {
        const project = await db.getProject(projectId);
        if (!project || project.orgId !== orgId) {
          return res.status(403).json({
            error: 'Cannot bind API key to a project outside your organization.',
            code: 'FORBIDDEN',
          });
        }
        if (!parsed.data.environment) {
          environment = project.environment;
        }
      }
    }

    const issued = await authRegistry.issueTenantApiKeyAsync(parsed.data.label, {
      orgId,
      projectId,
      userId: tenant?.userId ?? null,
      environment,
      scopes: parsed.data.scopes,
    });

    if (orgId) {
      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId: tenant?.userId ?? null,
        action: 'api_key.created',
        resourceType: 'api_key',
        resourceId: issued.keyId,
        metadata: {label: issued.label, environment: issued.environment, projectId, scopes: issued.scopes},
        ipAddress: req.ip ?? null,
      });
    }

      logStructured('info', 'api_key_issued', {tenantId: issued.tenantId, label: issued.label});
      return res.status(201).json(issued);
    }
  );

  app.get('/api/keys', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const rawProjectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;
    if (tenant.projectId && rawProjectId && rawProjectId !== tenant.projectId) {
      return res.status(403).json({
        error: 'Forbidden: project-scoped API key cannot access keys for another project.',
        code: 'FORBIDDEN',
      });
    }
    const effectiveProjectId = tenant.projectId ?? rawProjectId;
    const all = await authRegistry.listKeySummariesAsync(
      tenant.authMode === 'admin_key' ? undefined : tenant.tenantId,
      effectiveProjectId
    );
    const keys =
      tenant.authMode === 'admin_key'
        ? all
        : all.filter(
            (k) =>
              (k.tenantId === tenant.tenantId || (tenant.orgId && k.orgId === tenant.orgId)) &&
              (!tenant.projectId || k.projectId === tenant.projectId)
          );
    // Never return keyHash or raw secrets.
    return res.json({
      tenantId: tenant.tenantId,
      authMode: tenant.authMode,
      keys: keys.map((k) => ({
        keyId: k.keyId,
        tenantId: k.tenantId,
        orgId: k.orgId,
        projectId: k.projectId,
        environment: k.environment,
        keyPrefix: k.keyPrefix,
        label: k.label,
        isAdmin: k.isAdmin,
        isRevoked: k.isRevoked,
        revokedAt: k.revokedAt,
        concurrencyLimit: k.concurrencyLimit,
        scopes: k.scopes,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
      })),
    });
  });

  app.patch(
    '/api/keys/:keyId',
    requireTenantAuth,
    enforceTenantRateLimit,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
      if (label.length < 2 || label.length > 64) {
        return res.status(400).json({
          error: 'Key label must be between 2 and 64 characters.',
          code: 'VALIDATION_ERROR',
        });
      }
      const outcome = await authRegistry.renameTenantApiKeyAsync(req.params.keyId, label, tenant);
      if (outcome.forbidden) {
        return res.status(403).json({error: 'Forbidden: key belongs to another tenant.', code: 'FORBIDDEN'});
      }
      if (outcome.notFound) {
        return res.status(404).json({error: 'API key not found.', code: 'NOT_FOUND'});
      }
      if (outcome.ok && tenant.orgId) {
        await getDatabase().recordAuditLog({
          auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          orgId: tenant.orgId,
          userId: tenant.userId ?? null,
          action: 'api_key.renamed',
          resourceType: 'api_key',
          resourceId: req.params.keyId,
          metadata: {label},
          ipAddress: req.ip ?? null,
        });
      }
      return res.json({ok: outcome.ok, keyId: req.params.keyId, label});
    }
  );

  app.post(
    '/api/keys/:keyId/rotate',
    requireTenantAuth,
    enforceTenantRateLimit,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const revokePrevious = req.body?.revokePrevious !== false;
      const orgId = tenant.orgId;
      if (orgId && !revokePrevious) {
        const allowance = await checkApiKeyAllowance(orgId);
        if (!allowance.allowed) {
          return res.status(403).json({
            error: allowance.reason,
            code: 'PLAN_LIMIT_REACHED',
          });
        }
      }
      const outcome = await authRegistry.rotateTenantApiKeyAsync(req.params.keyId, tenant, {
        revokeOldImmediately: revokePrevious,
      });
      if (outcome.forbidden) {
        return res.status(403).json({
          error: 'Forbidden: cannot rotate a key outside your workspace.',
          code: 'FORBIDDEN',
        });
      }
      if (outcome.notFound || !outcome.issued) {
        return res.status(404).json({
          error: 'Active API key not found for rotation.',
          code: 'NOT_FOUND',
        });
      }
      if (tenant.orgId || outcome.issued.orgId) {
        await getDatabase().recordAuditLog({
          auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          orgId: outcome.issued.orgId ?? tenant.orgId ?? null,
          userId: tenant.userId ?? null,
          action: 'api_key.rotated',
          resourceType: 'api_key',
          resourceId: outcome.issued.keyId,
          metadata: {rotatedFromKeyId: req.params.keyId, revokedPrevious: outcome.revokedPrevious},
          ipAddress: req.ip ?? null,
        });
      }
      return res.status(201).json({
        ...outcome.issued,
        rotatedFromKeyId: req.params.keyId,
        revokedPrevious: Boolean(outcome.revokedPrevious),
      });
    }
  );

  app.get('/api/usage', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const db = getDatabase();
    const rows =
      tenant.authMode === 'admin_key' && typeof req.query.tenantId === 'string'
        ? await db.getUsageStatistics(req.query.tenantId)
        : await db.getUsageStatistics(tenant.tenantId);
    const totals = rows.reduce(
      (acc, r) => {
        acc.requestsCount += r.requestsCount || 0;
        acc.cacheHitsCount += r.cacheHitsCount || 0;
        acc.costUnitsSum += r.costUnitsSum || 0;
        acc.failedCount += r.failedCount || 0;
        return acc;
      },
      {requestsCount: 0, cacheHitsCount: 0, costUnitsSum: 0, failedCount: 0}
    );
    return res.json({tenantId: tenant.tenantId, days: rows, totals});
  });

  app.post('/api/retrieve', requireTenantAuth, verifiedEmailGuard, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = RetrieveRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid retrieval payload.',
        code: 'VALIDATION_ERROR',
        retryable: false,
      });
    }

    if (parsed.data.actions && parsed.data.actions.length > 0) {
      if (!config.browserService.browserActionsEnabled) {
        return res.status(400).json({
          error: 'Agent browser actions are disabled by platform configuration (ORIGINZERO_BROWSER_ACTIONS_ENABLED=false).',
          code: 'BROWSER_ACTIONS_DISABLED',
          retryable: false,
        });
      }
    }

    const requestedProjectId = parsed.data.projectId?.trim() || null;
    let effectiveProjectId = tenant.projectId ?? null;
    if (tenant.projectId) {
      if (requestedProjectId && requestedProjectId !== tenant.projectId) {
        return res.status(403).json({
          error: 'Forbidden: project-scoped API key cannot access another project.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = tenant.projectId;
    } else if (requestedProjectId) {
      const proj = await getDatabase().getProject(requestedProjectId);
      const allowedOrg = tenant.orgId || tenant.tenantId;
      if (!proj || (proj.orgId !== allowedOrg && tenant.authMode !== 'admin_key')) {
        return res.status(403).json({
          error: 'Forbidden: projectId does not belong to this workspace.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = proj.projectId;
    }

    const tenantScope = tenant.orgId || tenant.tenantId;
    const quota = await checkRetrievalAllowance(tenantScope);
    if (!quota.allowed) {
      return res.status(402).json({
        error: quota.reason || 'Monthly quota reached.',
        code: 'QUOTA_EXCEEDED',
        retryable: false,
      });
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };
    res.on('close', onClose);

    try {
      const rate = await tenantRateLimiter.checkAsync(tenantScope);
      res.set('X-RateLimit-Limit', String(rate.limit));
      res.set('X-RateLimit-Remaining', String(rate.remaining));
      res.set('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Tenant rate limit exceeded. Retry after the reset window.',
          code: 'RATE_LIMITED',
          retryable: true,
        });
      }

      const lane = classifyAuthModeToLane(tenant.authMode);
      const releaseLane = await workloadLanes.acquire(lane, {
        tenantId: tenantScope,
        tenantMaxConcurrency: tenant.concurrencyLimit,
        signal: abortController.signal,
      });

      let result;
      try {
        result = await engine.retrieve({
          tenantId: tenant.tenantId,
          tenantConcurrencyLimit: tenant.concurrencyLimit,
          projectId: effectiveProjectId,
          apiKeyId: tenant.apiKeyId ?? null,
          url: parsed.data.url,
          policy: parsed.data.policy,
          bypassCache: parsed.data.bypassCache,
          allowBrowser: parsed.data.allowBrowser,
          maxAgeSeconds: parsed.data.maxAgeSeconds,
          signal: abortController.signal,
          ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          actions: parsed.data.actions,
        });
      } finally {
        releaseLane();
      }

      res.set('X-OriginZero-Request-Id', result.requestId);
      res.set('X-OriginZero-Trace-Id', result.traceId);
      res.set('X-OriginZero-Layer', result.selectedLayer);
      res.set('X-OriginZero-Cache', result.cacheStatus);
      await meteringService
        .recordUsageEvent({
          tenantId: tenantScope,
          projectId: effectiveProjectId || '',
          apiKeyId: tenant.apiKeyId ?? null,
          usageCategory: 'web_retrieval',
          operationId: result.requestId,
          meterCode: 'web_retrieval',
          quantity: 1,
          idempotencyKey: `retr_${result.requestId}`,
          metadata: {
            layer: result.selectedLayer,
            cacheStatus: result.cacheStatus,
          },
        })
        .catch(() => {});
      if (tenant.orgId) {
        Promise.resolve(
          getDatabase().recordOrganizationFirstRetrieval(tenant.orgId, new Date().toISOString())
        ).catch(() => {});
      }
      fireAndForgetFunnelEvent(tenantScope, 'first_retrieval');
      if (tenantScope) {
        void recordAnalyticsEvent(
          tenantScope,
          'first_retrieve',
          {layer: result.selectedLayer},
          new Date().toISOString(),
          {enabled: config.growth.analyticsEnabled}
        )
          .then((isFirst) => {
            if (isFirst && tenant.userId) {
              void Promise.resolve(getDatabase().getUserById(tenant.userId))
                .then((u) => {
                  if (u) {
                    notificationService.queueFirstValueEmail({
                      tenantId: tenantScope,
                      to: u.email,
                      name: u.name || 'Developer',
                      actionLabel: 'web retrieval',
                    });
                  }
                })
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
      return res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      if (err instanceof LaneSaturatedError) {
        telemetryStore.recordGuardTrigger('lane_saturated');
        res.set('Retry-After', String(err.retryAfterSeconds));
        return res.status(429).json({
          error: err.message,
          code: err.code,
          lane: err.lane,
          retryable: true,
        });
      }
      const mapped = mapRetrievalErrorToHttp(err);
      if (mapped.code === 'SSRF_BLOCKED') {
        telemetryStore.recordGuardTrigger('ssrf_blocked');
      } else if (mapped.code === 'BROWSER_ACTIONS_SECURITY_BLOCKED') {
        telemetryStore.recordGuardTrigger('browser_actions_blocked');
      }
      logStructured('warn', 'retrieval_error', {
        tenantId: tenant.tenantId,
        code: mapped.code,
        status: mapped.status,
      });
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    } finally {
      res.off('close', onClose);
    }
  });

  app.post('/api/retrieve/actions', requireTenantAuth, verifiedEmailGuard, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if (!config.browserService.browserActionsEnabled) {
      return res.status(400).json({
        error: 'Agent browser actions are disabled by platform configuration (ORIGINZERO_BROWSER_ACTIONS_ENABLED=false).',
        code: 'BROWSER_ACTIONS_DISABLED',
        retryable: false,
      });
    }

    const parsed = BrowserActionsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid browser actions payload.',
        code: 'VALIDATION_ERROR',
        retryable: false,
      });
    }

    const requestedProjectId = parsed.data.projectId?.trim() || null;
    let effectiveProjectId = tenant.projectId ?? null;
    if (tenant.projectId) {
      if (requestedProjectId && requestedProjectId !== tenant.projectId) {
        return res.status(403).json({
          error: 'Forbidden: project-scoped API key cannot access another project.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = tenant.projectId;
    } else if (requestedProjectId) {
      const proj = await getDatabase().getProject(requestedProjectId);
      const allowedOrg = tenant.orgId || tenant.tenantId;
      if (!proj || (proj.orgId !== allowedOrg && tenant.authMode !== 'admin_key')) {
        return res.status(403).json({
          error: 'Forbidden: projectId does not belong to this workspace.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = proj.projectId;
    }

    const tenantScope = tenant.orgId || tenant.tenantId;
    const quota = await checkRetrievalAllowance(tenantScope);
    if (!quota.allowed) {
      return res.status(402).json({
        error: quota.reason || 'Monthly quota reached.',
        code: 'QUOTA_EXCEEDED',
        retryable: false,
      });
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };
    res.on('close', onClose);

    try {
      const rate = await tenantRateLimiter.checkAsync(tenantScope);
      res.set('X-RateLimit-Limit', String(rate.limit));
      res.set('X-RateLimit-Remaining', String(rate.remaining));
      res.set('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Tenant rate limit exceeded. Retry after the reset window.',
          code: 'RATE_LIMITED',
          retryable: true,
        });
      }

      const result = await engine.retrieve({
        tenantId: tenant.tenantId,
        tenantConcurrencyLimit: tenant.concurrencyLimit,
        projectId: effectiveProjectId,
        apiKeyId: tenant.apiKeyId ?? null,
        url: parsed.data.url,
        policy: parsed.data.policy ?? 'balanced',
        bypassCache: true,
        allowBrowser: true,
        signal: abortController.signal,
        ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
        actions: parsed.data.actions,
      });

      res.set('X-OriginZero-Request-Id', result.requestId);
      res.set('X-OriginZero-Trace-Id', result.traceId);
      res.set('X-OriginZero-Layer', result.selectedLayer);
      res.set('X-OriginZero-Cache', result.cacheStatus);
      await meteringService
        .recordUsageEvent({
          tenantId: tenantScope,
          projectId: effectiveProjectId || '',
          apiKeyId: tenant.apiKeyId ?? null,
          usageCategory: 'web_retrieval',
          operationId: result.requestId,
          meterCode: 'browser_action_session',
          quantity: 1,
          idempotencyKey: `bact_${result.requestId}`,
          metadata: {
            layer: result.selectedLayer,
            cacheStatus: result.cacheStatus,
            actionCount: parsed.data.actions.length,
          },
        })
        .catch(() => {});
      if (tenant.orgId) {
        Promise.resolve(
          getDatabase().recordOrganizationFirstRetrieval(tenant.orgId, new Date().toISOString())
        ).catch(() => {});
      }
      return res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      const mapped = mapRetrievalErrorToHttp(err);
      logStructured('warn', 'browser_actions_error', {
        tenantId: tenant.tenantId,
        code: mapped.code,
        status: mapped.status,
      });
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    } finally {
      res.off('close', onClose);
    }
  });

  app.get('/api/cache/stats', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    return res.json(engine.ghost.getStats(tenant.tenantId));
  });

  app.post('/api/cache/invalidate', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = CacheInvalidateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({error: 'Invalid cache invalidation request.', code: 'VALIDATION_ERROR'});
    }
    if (tenant.authMode === 'api_key' && tenant.projectId && parsed.data.all) {
      return res.status(403).json({
        error: 'Project-scoped API keys cannot invalidate organization-wide caches.',
        code: 'FORBIDDEN',
      });
    }

    const removed = await engine.ghost.invalidate(
      tenant.tenantId,
      parsed.data.all ? undefined : parsed.data.url
    );
    return res.json({
      ok: true,
      tenantId: tenant.tenantId,
      removed,
      stats: engine.ghost.getStats(tenant.tenantId),
    });
  });

  app.get('/api/metrics', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const summary = telemetryStore.getSummary(
      tenant.authMode === 'admin_key' ? undefined : tenant.tenantId
    );
    return res.json({
      tenantId: tenant.tenantId,
      cache: engine.ghost.getStats(tenant.tenantId),
      telemetry: summary,
    });
  });

  const requireResearchEnabled: express.RequestHandler = (_req, res, next) => {
    if (!researchModel) {
      return res.status(404).json({
        error: 'Research is not enabled on this deployment.',
        code: 'RESEARCH_DISABLED',
        retryable: false,
      });
    }
    return next();
  };

  app.post('/api/research', requireResearchEnabled, requireTenantAuth, enforceVerifiedRetrievalAndQuota, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = ResearchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid research payload.',
        code: 'VALIDATION_ERROR',
        retryable: false,
      });
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const result = await runResearch(parsed.data, {
        model: researchModel!,
        signal: abortController.signal,
        limits: {
          maxSources: config.research.maxSources,
          maxSourceChars: config.research.maxSourceChars,
          timeoutMs: config.research.timeoutMs,
          maxOutputTokens: config.research.maxOutputTokens,
          retrievalConcurrency: Math.min(2, Math.max(1, tenant.concurrencyLimit)),
        },
        adapter: {
          retrieve: (url, signal) =>
            engine.retrieve({
              tenantId: tenant.tenantId,
              tenantConcurrencyLimit: tenant.concurrencyLimit,
              projectId: tenant.projectId ?? null,
              apiKeyId: tenant.apiKeyId ?? null,
              url,
              policy: 'balanced',
              signal,
              ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
            }),
        },
      });
      logStructured('info', 'research_completed', {
        tenantId: tenant.tenantId,
        sourcesRequested: result.usage.sourcesRequested,
        sourcesUsed: result.usage.sourcesUsed,
        latencyMs: result.latencyMs,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted) return;
      if (err instanceof ResearchError) {
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          retryable: err.retryable,
          ...(err.sources ? {sources: err.sources} : {}),
        });
      }
      logStructured('error', 'research_error', {
        tenantId: tenant.tenantId,
        error: err instanceof Error ? err.message : 'unknown',
      });
      return res.status(500).json({error: 'Research failed.', code: 'RESEARCH_FAILED', retryable: true});
    } finally {
      res.off('close', onClose);
    }
  });



  app.get('/api/history', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const db = getDatabase();
    const rawProjectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;
    if (tenant.projectId && rawProjectId && rawProjectId !== tenant.projectId) {
      return res.status(403).json({
        error: 'Forbidden: project-scoped API key cannot access history for another project.',
        code: 'FORBIDDEN',
      });
    }
    const effectiveProjectId = tenant.projectId ?? rawProjectId;
    if (effectiveProjectId && tenant.authMode !== 'admin_key') {
      const proj = await db.getProject(effectiveProjectId);
      const allowedOrg = tenant.orgId || tenant.tenantId;
      if (!proj || proj.orgId !== allowedOrg) {
        return res.status(403).json({
          error: 'Forbidden: projectId does not belong to this workspace.',
          code: 'FORBIDDEN',
        });
      }
    }
    try {
      const history = await db.listRetrievalHistoryForTenant(
        tenant.tenantId,
        25,
        effectiveProjectId
      );
      return res.json({
        tenantId: tenant.tenantId,
        history,
      });
    } catch (err) {
      logStructured('warn', 'history_read_failed', {
        tenantId: tenant.tenantId,
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
      return res.json({tenantId: tenant.tenantId, history: []});
    }
  });

  app.post('/api/keys/revoke', requireTenantAuth, enforceTenantRateLimit, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if (tenant.authMode === 'preview_session') {
      return res.status(403).json({
        error: 'Preview sessions cannot revoke workspace API keys.',
        code: 'FORBIDDEN',
      });
    }
    if (tenant.authMode === 'api_key' && tenant.projectId) {
      return res.status(403).json({
        error: 'Project API keys cannot revoke credentials; manage keys from your customer workspace session.',
        code: 'FORBIDDEN',
      });
    }
    if (tenant.authMode === 'customer_session') {
      if (!tenant.emailVerified && !(!config.isProduction && config.auth.allowUnverifiedDev)) {
        return res.status(403).json({
          error: 'Email verification required to perform this action. Please verify your email address.',
          code: 'EMAIL_NOT_VERIFIED',
        });
      }
      const role = (tenant.orgRole || '').toLowerCase();
      if (role !== 'owner' && role !== 'admin') {
        return res.status(403).json({
          error: 'Insufficient workspace permissions for this action.',
          code: 'FORBIDDEN',
        });
      }
    }
    const body = (req.body || {}) as {apiKey?: unknown; tenantId?: unknown; keyId?: unknown};
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const targetTenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const keyId = typeof body.keyId === 'string' ? body.keyId.trim() : '';

    if (!apiKey && !targetTenantId && !keyId) {
      return res.status(400).json({
        error: 'Provide keyId, apiKey, or tenantId for revocation.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (keyId) {
      const outcome = await authRegistry.revokeApiKeyByIdForTenantAsync(keyId, tenant);
      if (outcome.forbidden) {
        return res.status(403).json({
          error: 'Cannot revoke an API key belonging to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      if (tenant.orgId && outcome.revoked) {
        await getDatabase().recordAuditLog({
          auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          orgId: tenant.orgId,
          userId: tenant.userId ?? null,
          action: 'api_key.revoked',
          resourceType: 'api_key',
          resourceId: keyId,
          ipAddress: req.ip ?? null,
        });
      }
      return res.json({ok: true, revoked: outcome.revoked, keyId});
    }

    if (apiKey) {
      const outcome = await authRegistry.revokeApiKeyForTenantAsync(apiKey, tenant);
      if (outcome.forbidden) {
        return res.status(403).json({
          error: 'Cannot revoke an API key belonging to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      return res.json({ok: true, revoked: outcome.revoked});
    }

    const outcome = await authRegistry.revokeApiKeysForTenantIdAsync(targetTenantId, tenant);
    if (outcome.forbidden) {
      return res.status(403).json({
        error: 'Cannot revoke an API key belonging to another tenant or root admin.',
        code: 'FORBIDDEN',
      });
    }
    return res.json({ok: true, revoked: outcome.revoked, tenantId: targetTenantId});
  });

  app.get('/api/db/health', requireTenantAuth, async (_req, res) => {
    return res.json(await checkDatabaseHealthAsync());
  });

  app.post('/api/db/backup', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || authRegistry.hasAdminConfigured()) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to trigger database backups.',
        code: 'FORBIDDEN',
      });
    }
    const result = createDatabaseBackup();
    return res.json(result);
  });

  app.post('/api/benchmark', requireTenantAuth, enforceVerifiedRetrievalAndQuota, async (req, res) => {
    const parsedUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const targetUrl = parsedUrl || 'https://example.com';
    const tenant = (req as RequestWithTenant).tenant!;

    const startTime = performance.now();
    try {
      const result = await engine.retrieve({
        tenantId: tenant.tenantId,
        tenantConcurrencyLimit: tenant.concurrencyLimit,
        projectId: tenant.projectId ?? null,
        apiKeyId: tenant.apiKeyId ?? null,
        url: targetUrl,
        policy: 'balanced',
        bypassCache: false,
        allowBrowser: true,
        ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
      });

      const totalMs = Math.max(1, Math.round(performance.now() - startTime));
      const isHttpOk = (result.httpStatus >= 200 && result.httpStatus < 300) || result.httpStatus === 304;
      const isSuccess = isHttpOk && result.decision.resultStatus === 'success';

      return res.json({
        url: targetUrl,
        measured: true,
        sampleCount: 1,
        results: [
          {
            engine: 'OriginZero Auto (Hybrid)',
            success: isSuccess,
            httpStatus: result.httpStatus,
            resultStatus: result.decision.resultStatus,
            p50LatencyMs: totalMs,
            p95LatencyMs: totalMs,
            qualityScore: result.qualityScore,
            freshness: result.cacheStatus === 'HIT' ? 'Cached' : 'Real-time',
            browserFallbackFreq: result.fallbackUsed ? '100%' : '0%',
            resourceConsumption: `Adaptive (${result.selectedLayer})`,
          },
        ],
      });
    } catch (err) {
      const mapped = mapRetrievalErrorToHttp(err);
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    }
  });

  app.post('/api/waitlist', async (req, res, next) => {
    try {
      const rate = await waitlistRateLimiter.checkAsync(`waitlist:${req.ip || 'local'}`);
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Too many waitlist submissions. Please wait a minute and retry.',
          code: 'RATE_LIMITED',
        });
      }
      const parsed = WaitlistRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid submission fields.',
          code: 'VALIDATION_ERROR',
        });
      }

    const record = {
      email: parsed.data.email,
      workload: parsed.data.workload,
      volume: parsed.data.volume,
      submittedAt: new Date().toISOString(),
    };
    try {
      await getDatabase().saveWaitlist(record);
    } catch (dbErr) {
      logStructured('error', 'waitlist_db_persist_failed', {
        error: dbErr instanceof Error ? dbErr.message : 'Unknown DB error',
      });
      return res.status(503).json({
        ok: false,
        error: 'Waitlist storage is temporarily unavailable. Please retry shortly.',
        code: 'SERVICE_UNAVAILABLE',
      });
    }

    let emailQueued = false;
    if (emailService.isConfigured()) {
      try {
        const mail = await emailService.sendWaitlistWelcomeEmail({
          email: record.email,
          workload: record.workload,
          volume: record.volume,
          submittedAt: record.submittedAt,
        });
        emailQueued = mail.sent;
        if (!mail.sent) {
          logStructured('warn', 'waitlist_email_not_sent', {reason: mail.reason || 'unknown'});
        }
      } catch (mailErr) {
        logStructured('warn', 'waitlist_email_failed', {
          error: mailErr instanceof Error ? mailErr.message : 'Unknown mail error',
        });
      }
    }

    let position: number | null = null;
    try {
      const wl = await waitlistReferralService.joinWaitlist({
        email: record.email,
        workload: record.workload,
        volume: record.volume,
        referralCode: typeof req.body?.referralCode === 'string' ? req.body.referralCode : null,
      });
      position = wl.entry.position;
    } catch {
      // non-fatal; waitlists are also persisted in legacy table above
    }

      return res.status(201).json({
        ok: true,
        submission: record,
        emailQueued,
        ...(position !== null ? {position, message: `You're #${position} in line.`} : {}),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/email/status', requireTenantAuth, (_req, res) => {
    return res.json(emailService.getStatus());
  });

  app.post('/api/email/test', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || authRegistry.hasAdminConfigured()) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to send test transactional emails.',
        code: 'FORBIDDEN',
      });
    }

    const parsed = EmailTestRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid email test payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const result = await emailService.sendTestEmail(parsed.data);
    if (!result.sent) {
      return res.status(result.statusCode || 503).json({
        ok: false,
        sent: false,
        error: result.reason || 'Email delivery unavailable.',
        code: result.statusCode === 503 ? 'EMAIL_UNCONFIGURED' : 'EMAIL_SEND_FAILED',
      });
    }
    return res.json({ok: true, sent: true, id: result.id});
  });

  app.use(
    '/api/registry',
    requireRegistryAuth,
    createRegistryRouter({
      registry,
      allowLoopbackForTests: options.allowLoopbackForTests,
      beforeDiscover: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
    })
  );

  app.use(
    '/api/benchmarks',
    requireTenantAuth,
    createBenchmarkRouter(engine, {
      beforeRun: enforceVerifiedRetrievalAndQuota,
    })
  );

  const temporalService = new TemporalIntelligenceService({
    engine,
    allowLoopbackForTests: options.allowLoopbackForTests,
  });
  const temporalScheduler = new TemporalMonitorScheduler({
    service: temporalService,
    enabled: options.enableTemporalScheduler ?? false,
  });
  if (options.enableTemporalScheduler) {
    temporalScheduler.start();
  }

  app.use(
    '/api/temporal',
    requireTenantAuth,
    createTemporalRouter(temporalService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) => enforceVerifiedRetrievalAndQuota(req, res, next),
    })
  );

  const rawVaultService = new RawVaultService({
    config: options.rawVaultConfig,
  });

  const extractionService = new ExtractionService({
    vaultService: rawVaultService,
  });

  app.use(
    '/api/model-intelligence/vault',
    requireTenantAuth,
    createRawVaultRouter(rawVaultService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
      getIngestionQueue: () => ingestionQueueRef,
    })
  );

  app.use(
    '/api/model-intelligence/extraction',
    requireTenantAuth,
    createExtractionRouter(extractionService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
    })
  );

  const spacesService = new SpacesService();
  const retrievalStore = new RetrievalStore();
  const vectorStoreStack = resolveVectorStoreStack({
    env: process.env,
    pgVectorStore: options.pgVectorStoreOverride,
  });
  vectorStoreStackRef = vectorStoreStack;
  if (vectorStoreStack.modeRequested === 'pgvector' || vectorStoreStack.dualWrite) {
    await vectorStoreStack.probeAvailability();
  }
  const embeddingService = new EmbeddingService({
    store: retrievalStore,
    vectorStore: vectorStoreStack.pgVectorStore,
    vectorStoreMode: vectorStoreStack.modeRequested,
    vectorDualWrite: vectorStoreStack.dualWrite,
  });
  const knowledgeGraphEngine = new KnowledgeGraphEngine(retrievalStore);
  const evidenceService = new EvidenceService(retrievalStore);
  const keywordRetriever = new KeywordRetriever(retrievalStore);
  const semanticRetriever = new SemanticRetriever(retrievalStore, embeddingService, {
    vectorStore: vectorStoreStack.pgVectorStore,
    vectorStoreMode: vectorStoreStack.modeRequested,
  });
  const structuredRetriever = new StructuredRetriever(retrievalStore);
  const hybridRetriever = new HybridRetriever({
    keywordRetriever,
    semanticRetriever,
    structuredRetriever,
  });
  const retrievalService = new RetrievalService({
    store: retrievalStore,
    spacesService,
    embeddingService,
    evidenceService,
  });
  const indexingService = new IndexingService({
    store: retrievalStore,
    embeddingService,
    knowledgeGraphEngine,
    evidenceService,
  });
  const evaluationService = new RetrievalEvaluationService(hybridRetriever);

  const ingestionQueue = new IngestionQueueService({
    extractionService,
    indexingService,
    enabled: options.asyncIngestEnabledOverride,
    queueOverride: options.asyncIngestQueueOverride,
  });
  ingestionQueueRef = ingestionQueue;
  setActiveIngestionQueueService(ingestionQueue);
  setIngestionQueueMetricsProvider(() => ingestionQueue.getMetricsSnapshot());
  if (ingestionQueue.isActive() && options.enableAsyncIngestWorker !== false) {
    ingestionQueue.startWorker();
  }

  app.use(
    '/api/model-intelligence/ingestion',
    requireTenantAuth,
    createIngestionJobsRouter(ingestionQueue.jobStore, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      isQueueEnabled: () => ingestionQueue.isActive(),
    })
  );

  app.use(
    '/api/model-intelligence',
    requireTenantAuth,
    createRetrievalRouter({
      store: retrievalStore,
      hybridRetriever,
      retrievalService,
      indexingService,
      evaluationService,
      beforeSearch: (req, res, next) => enforceTenantRateLimit(req, res, next),
    })
  );

  const onboardingStore = new OnboardingStore();
  app.use(
    '/api/model-intelligence',
    requireTenantAuth,
    createOnboardingRouter(onboardingStore, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) => enforceTenantRateLimit(req, res, next),
    })
  );

  app.use(
    '/api/model-intelligence/spaces',
    requireTenantAuth,
    createSpacesRouter(spacesService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
    })
  );

  const modelsStore = new ModelsStore();
  const credentialVault = new CredentialVault();
  const modelsService = new ModelsService({
    store: modelsStore,
    vault: credentialVault,
    guardOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
  });
  const workspaceStore = new WorkspaceStore();
  const workspaceService = new WorkspaceService({
    store: workspaceStore,
    modelsService,
    retrievalService,
  });

  app.use(
    '/api/model-intelligence/models',
    requireTenantAuth,
    createModelsRouter(modelsService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
    })
  );

  app.use(
    '/api/model-intelligence/workspaces',
    requireTenantAuth,
    createWorkspaceRouter(workspaceService, {
      beforeRead: (req, res, next) => enforceTenantRateLimit(req, res, next),
      beforeMutate: (req, res, next) =>
        verifiedEmailGuard(req, res, (err?: unknown) => {
          if (err) return next(err);
          return enforceTenantRateLimit(req, res, next);
        }),
    })
  );

  // Phase 7: Training Studio, Dataset Intelligence & Model Evaluation
  const datasetStore = new DatasetStore();
  const datasetService = new DatasetService({
    store: datasetStore,
    spacesService,
    retrievalStore,
  });
  const evaluationStore = new EvaluationStore();
  const modelEvaluationService = new EvaluationService({
    store: evaluationStore,
    datasetStore,
    modelsService,
  });

  // GIE-02/03/04/05: Additive, feature-flagged (ORIGINZERO_GIE_ENABLED=false by default)
  const {services: gieServices, router: gieRouter} = createGieMountedRouter();

  app.use(
    '/api/model-intelligence/datasets',
    requireTenantAuth,
    createDatasetsRouter(datasetService, {
      engine,
      allowLoopbackForTests: options.allowLoopbackForTests,
      gieVerificationService: gieServices.verificationService,
      isGieEnabled,
      beforeRead: [(req, res, next) => enforceTenantRateLimit(req, res, next)],
      beforeMutate: [
        (req, res, next) =>
          verifiedEmailGuard(req, res, (err?: unknown) => {
            if (err) return next(err);
            return enforceTenantRateLimit(req, res, next);
          }),
      ],
    })
  );

  app.use(
    '/api/model-intelligence/evaluation',
    requireTenantAuth,
    createEvaluationRouter(modelEvaluationService, {
      beforeRead: [(req, res, next) => enforceTenantRateLimit(req, res, next)],
      beforeMutate: [
        (req, res, next) =>
          verifiedEmailGuard(req, res, (err?: unknown) => {
            if (err) return next(err);
            return enforceTenantRateLimit(req, res, next);
          }),
      ],
    })
  );

  const finetuningService = new FinetuningService({
    store: new FinetuningStore(),
    datasetService,
    modelsService,
    vault: credentialVault,
    quotaEngine,
    meteringService,
    pythonClient: pythonServiceClient,
    guardOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
    onJobSucceeded: async (job, userId) => {
      if (!modelEvaluationService.isComparisonEnabled() || !job.registeredModelId) {
        return;
      }
      const models = await modelsService.store.listModelConfigs(job.tenantId, {includeDisabled: false});
      const baseModel =
        models.find((m) => m.modelName === job.baseModel && m.provider === job.provider && m.modelId !== job.registeredModelId) ??
        models.find((m) => m.modelName === job.baseModel && m.modelId !== job.registeredModelId);
      if (!baseModel) {
        return;
      }
      const run = await modelEvaluationService.compareModels({
        tenantId: job.tenantId,
        name: `Auto-compare: ${job.baseModel} vs ${job.fineTunedModel || job.adapterName || 'tuned'}`,
        datasetId: job.datasetId,
        versionId: job.versionId,
        baseModelId: baseModel.modelId,
        tunedModelId: job.registeredModelId,
        split: 'val',
        splitRatio: job.valSplitRatio ?? 0.9,
        userId,
      });
      return {runId: run.runId};
    },
  });

  app.use(
    '/api/model-intelligence/finetuning',
    requireTenantAuth,
    createFinetuningRouter(finetuningService, {
      beforeRead: [(req, res, next) => enforceTenantRateLimit(req, res, next)],
      beforeMutate: [
        (req, res, next) =>
          verifiedEmailGuard(req, res, (err?: unknown) => {
            if (err) return next(err);
            return enforceTenantRateLimit(req, res, next);
          }),
      ],
    })
  );

  // Phase 10: Distillation Bridge (flag-gated: ORIGINZERO_DISTILLATION_ENABLED=true)
  const distillationService = new DistillationService({
    store: new DistillationStore(),
    datasetService,
    modelsService,
    finetuningService,
    evaluationService: modelEvaluationService,
  });

  app.use(
    '/api/model-intelligence/distillation',
    requireTenantAuth,
    createDistillationRouter(distillationService, {
      beforeRead: [(req, res, next) => enforceTenantRateLimit(req, res, next)],
      beforeMutate: [
        (req, res, next) =>
          verifiedEmailGuard(req, res, (err?: unknown) => {
            if (err) return next(err);
            return enforceTenantRateLimit(req, res, next);
          }),
      ],
    })
  );


  // Phase 6: Universal Connector Framework
  const connectorStore = new ConnectorStore();
  const connectorRegistry = new ConnectorRegistry({
    guardOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
    allowLocalDbForTests: options.allowLoopbackForTests,
  });
  const connectorPermissionMapper = new ConnectorPermissionMapper({
    store: connectorStore,
    spacesService,
  });
  const connectorPipeline = new ConnectorIngestionPipeline({
    store: connectorStore,
    vaultService: rawVaultService,
    extractionService,
    spacesService,
    permissionMapper: connectorPermissionMapper,
    indexingService,
  });
  const connectorService = new ConnectorService({
    store: connectorStore,
    registry: connectorRegistry,
    pipeline: connectorPipeline,
  });
  const connectorScheduler = new ConnectorScheduler({
    service: connectorService,
  });
  if (process.env.NODE_ENV !== 'test' && process.env.ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED !== 'false') {
    connectorScheduler.start();
  }
  connectorWebhookRouter = createConnectorWebhookRouter(connectorService);

  app.use(
    '/api/model-intelligence/connectors',
    createConnectorOAuthCallbackRouter(connectorService)
  );

  app.use(
    '/api/model-intelligence/connectors',
    requireTenantAuth,
    createConnectorsRouter(connectorService, {
      beforeRead: [(req, res, next) => enforceTenantRateLimit(req, res, next)],
      beforeMutate: [
        (req, res, next) =>
          verifiedEmailGuard(req, res, (err?: unknown) => {
            if (err) return next(err);
            return enforceTenantRateLimit(req, res, next);
          }),
      ],
    })
  );

  // Phase 8: Continuous Intelligence, AI Observability & ModelOps
  const observabilityStore = new ObservabilityStore();
  if (getActiveDatabaseDriver() === 'sqlite') {
    observabilityStore.resolveBackend();
  }
  const observabilityService = new ObservabilityService({
    store: observabilityStore,
    registerAsGlobalSink: true,
  });
  const freshnessDriftEngine = new FreshnessDriftEngine(observabilityStore);
  const modelPerformanceEngine = new ModelPerformanceEngine(observabilityStore);
  const diagnosticsEngine = new DiagnosticsEngine(observabilityStore);
  const alertingService = new AlertingService({
    store: observabilityStore,
    emailService,
    allowLoopbackForTests: options.allowLoopbackForTests,
  });
  const monitoringScheduler = new MonitoringScheduler({
    store: observabilityStore,
    evaluationService: modelEvaluationService,
    driftEngine: freshnessDriftEngine,
    performanceEngine: modelPerformanceEngine,
    diagnosticsEngine,
    alertingService,
    registerEventHook: true,
  });
  if (process.env.NODE_ENV !== 'test' && process.env.ORIGINZERO_MONITORING_SCHEDULER_ENABLED !== 'false') {
    monitoringScheduler.start();
  }

  const phase8ReadGuards = [(req: Request, res: express.Response, next: express.NextFunction) => enforceTenantRateLimit(req, res, next)];
  const phase8MutateGuards = [
    (req: Request, res: express.Response, next: express.NextFunction) =>
      verifiedEmailGuard(req, res, (err?: unknown) => {
        if (err) return next(err);
        return enforceTenantRateLimit(req, res, next);
      }),
  ];

  const backupService = new BackupService({
    backupDir: options.backupDir ?? (process.env.ORIGINZERO_BACKUP_DIR?.trim() || undefined),
  });
  const readinessService = new ReadinessService({
    backupService,
    getStorageInfo: () => ({
      driver: rawVaultService.config.storageDriver,
      vaultRootDir:
        rawVaultService.config.storageDriver === 'local'
          ? rawVaultService.config.localRootDir
          : null,
      s3BucketConfigured: Boolean(rawVaultService.config.s3?.bucket),
    }),
    getSchedulerStates: () => ({
      connectorSchedulerRunning: connectorScheduler.isRunning(),
      monitoringSchedulerRunning: monitoringScheduler.isRunning(),
    }),
  });

  app.use(
    '/api/model-intelligence/observability',
    requireTenantAuth,
    createObservabilityRouter(
      {
        observabilityService,
        performanceEngine: modelPerformanceEngine,
        readinessService,
        backupService,
        getVaultRootDir: () =>
          rawVaultService.config.storageDriver === 'local'
            ? rawVaultService.config.localRootDir
            : null,
        getSqliteDbPath: () => {
          const active = getDatabase() as {getDbPath?: () => string};
          return typeof active.getDbPath === 'function' ? active.getDbPath() : null;
        },
      },
      {
        beforeRead: phase8ReadGuards,
        beforeMutate: phase8MutateGuards,
        allowLoopbackForTests: options.allowLoopbackForTests,
      }
    )
  );
  app.use(
    '/api/model-intelligence/monitoring',
    requireTenantAuth,
    createMonitoringRouter(
      {
        monitoringScheduler,
        driftEngine: freshnessDriftEngine,
        performanceEngine: modelPerformanceEngine,
      },
      {beforeRead: phase8ReadGuards, beforeMutate: phase8MutateGuards}
    )
  );
  app.use(
    '/api/model-intelligence/alerts',
    requireTenantAuth,
    createAlertsRouter(alertingService, {beforeRead: phase8ReadGuards, beforeMutate: phase8MutateGuards})
  );
  app.use(
    '/api/model-intelligence/diagnostics',
    requireTenantAuth,
    createDiagnosticsRouter(diagnosticsEngine, observabilityStore, {
      beforeRead: phase8ReadGuards,
      beforeMutate: phase8MutateGuards,
    })
  );


  const watchService = new WatchService({
    config,
    engine,
    temporalService,
    quotaEngine,
    meteringService,
    allowLoopbackForTests: options.allowLoopbackForTests,
    onFactDelta: async ({delta, target}) => {
      await datasetService.propagateFactDelta({
        tenantId: delta.tenantId,
        sourceUrl: target.canonicalUrl,
        deltaId: delta.deltaId,
        detectedAt: delta.detectedAt,
        alertingService,
        monitoringScheduler,
      });
    },
  });

  app.use(
    '/api/watches',
    requireTenantAuth,
    createWatchRouter(watchService, {
      isEnabled: () => process.env.ORIGINZERO_FACT_STREAM_ENABLED?.trim().toLowerCase() === 'true',
      beforeRead: phase8ReadGuards,
      beforeMutate: phase8MutateGuards,
    })
  );

  const mcpServer = createOriginZeroMcpServer({
    engine,
    authRegistry,
    rateLimiter: tenantRateLimiter,
    appPublicUrl: config.billing.appPublicUrl ?? undefined,
    allowLoopbackForTests: options.allowLoopbackForTests,
    temporalService,
    spacesService,
    retrievalService,
    workspaceService,
    modelsService,
    distillationService,
    watchService,
    datasetService,
    evaluationService: modelEvaluationService,
    finetuningService,
    commercialStore,
  });

  app.use(
    '/api/commercial',
    (req, res, next) => {
      if (req.path.startsWith('/webhooks')) {
        return next();
      }
      return requireTenantAuth(req, res, next);
    },
    createCommercialRouter({
      meteringService,
      pricingEngine,
      paymentRouter,
      quotaEngine,
      onboardingService,
      verifiedEmailGuard,
    })
  );

  app.use('/api/v1/gie', requireTenantAuth, gieRouter);

  const notificationService = new NotificationService({
    config,
    emailService,
    onboardingStore,
  });
  const waitlistReferralService = new WaitlistReferralService({
    config,
    emailService,
  });

  app.use(
    createGrowthRouter({
      config,
      notificationService,
      waitlistReferralService,
      requireTenantAuth,
      requireAdmin: requireAdminKeyOrPlatformAdmin,
    })
  );

  app.use(
    createSaasRouter({
      config,
      customerAuth,
      requireTenantAuth,
      engine,
      tenantRateLimiter,
      allowLoopbackForTests: options.allowLoopbackForTests,
      getActiveSessionsCount: () => mcpServer.activeSessions.size,
      temporalService,
      notificationService,
      waitlistReferralService,
      onPurgeTenantData: async ({storageTargets}) => {
        for (const target of storageTargets) {
          if (target.storageDriver === rawVaultService.storage.driverName) {
            await rawVaultService.storage.deleteBlob(target.storageKey).catch(() => {});
          }
        }
      },
    })
  );
  app.use(
    createIntegrationRoutes({
      requireTenantAuth,
      benchmarkRateLimiter: enforceTenantRateLimit,
    })
  );
  // Browser navigations to /mcp (the public MCP docs page) fall through to the SPA; MCP clients keep transport auth.
  const isBrowserNavigation = (req: Request) =>
    req.method === 'GET' &&
    !req.headers.authorization &&
    !req.headers['x-api-key'] &&
    !req.headers['mcp-session-id'] &&
    /text\/html/i.test(req.headers.accept ?? '') &&
    !/text\/event-stream/i.test(req.headers.accept ?? '');
  app.use('/mcp', (req, res, next) => (isBrowserNavigation(req) ? next() : mcpServer.router(req, res, next)));

  // JSON 404 handler for unmatched /api routes so SPA fallback never returns HTTP 200 HTML
  app.use('/api', (_req, res) => {
    return res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  // Sanitized JSON error boundary for all /api routes (never leak stack traces or HTML)
  app.use(
    '/api',
    (
      err: unknown,
      req: Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      reportServerError('api_unhandled_error', err, {
        path: req.path,
        method: req.method,
        statusCode: 500,
      });
      if (res.headersSent) {
        return;
      }
      return res.status(500).json({
        error: 'Internal server error.',
        code: 'INTERNAL_ERROR',
      });
    }
  );

  if (!options.skipVite) {
    if (!config.isProduction) {
      app.get('/@vite/client', (_req, res) => {
        res.set({
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        });
        res.type('application/javascript').send(`import "/@vite/env";
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(id) {
  return id;
}
export class ErrorOverlay {}
`);
      });

      let viteMiddlewaresPromise: Promise<express.RequestHandler> | null = null;
      const getViteMiddlewares = () => {
        if (!viteMiddlewaresPromise) {
          viteMiddlewaresPromise = import('vite')
            .then(async ({createServer: createViteServer}) => {
              const vite = await createViteServer({
                server: {
                  middlewareMode: true,
                  allowedHosts: true,
                  hmr: false,
                  ws: false,
                  watch: null,
                },
                appType: 'spa',
              });
              // Pre-warm client module graph / dep optimization in background so first browser load is fast
              void vite.transformRequest('/src/main.tsx').catch(() => {});
              return vite.middlewares as unknown as express.RequestHandler;
            })
            .catch((err) => {
              viteMiddlewaresPromise = null;
              throw err;
            });
        }
        return viteMiddlewaresPromise;
      };

      getViteMiddlewares().catch((err) => {
        console.error('Failed to initialize Vite middleware:', err);
      });

      app.use(async (req, res, next) => {
        if (!req.path.startsWith('/node_modules/')) {
          const origWriteHead = res.writeHead.bind(res);
          res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
            if (!res.headersSent) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
              res.setHeader('Pragma', 'no-cache');
              res.setHeader('Expires', '0');
            }
            return origWriteHead(...args);
          }) as typeof res.writeHead;
        }
        try {
          const middlewares = await getViteMiddlewares();
          middlewares(req, res, next);
        } catch (err) {
          next(err);
        }
      });
    } else {
      const distPath = path.resolve(projectRoot, 'dist');
      app.use(express.static(distPath, {index: false}));
      app.get('*', (_req, res) => {
        res.set({
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        });
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return {
    app,
    engine,
    authRegistry,
    customerAuth,
    tenantRateLimiter,
    waitlistRateLimiter,
    registry,
    temporalService,
    temporalScheduler,
    rawVaultService,
    ingestionQueue,
    connectorService,
    connectorScheduler,
    observabilityService,
    monitoringScheduler,
    backupService,
    readinessService,
    commercialStore,
    meteringService,
    pricingEngine,
    paymentRouter,
    quotaEngine,
    onboardingService,
    config,
    mcpServer,
  };
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  try {
    const listenPort = resolveServerPort();
    let initialized: Awaited<ReturnType<typeof createOriginZeroApp>> | null = null;
    let initFailed = false;

    const appPromise = (async () => {
      const {bootstrapRuntimeSecrets} = await import('./server/config/secretsManager.ts');
      await bootstrapRuntimeSecrets();
      const bootConfig = loadOriginZeroConfig();
      await initializeDatabase(process.env);
      const created = await createOriginZeroApp({
        config: bootConfig,
        enableRegistryScheduler: process.env.ORIGINZERO_REGISTRY_SCHEDULER_ENABLED !== 'false',
        enableTemporalScheduler: process.env.ORIGINZERO_TEMPORAL_SCHEDULER_ENABLED !== 'false',
      });
      initialized = created;
      return created;
    })();

    const httpServer = http.createServer((req, res) => {
      if (initialized) {
        initialized.app(req, res);
        return;
      }
      if (initFailed) {
        res.statusCode = 503;
        res.end('OriginZero startup failed.');
        return;
      }
      void appPromise
        .then(({app}) => {
          app(req, res);
        })
        .catch(() => {
          if (!res.headersSent) {
            res.statusCode = 503;
            res.end('OriginZero startup failed.');
          }
        });
    });

    httpServer.listen(listenPort, '0.0.0.0', () => {
      console.log(`OriginZero server listening on http://0.0.0.0:${listenPort}`);
      if (isNoProviderMode()) {
        console.log(
          `[no-provider-mode] Sovereign Mode active (zero external providers). Degraded features: ${getNoProviderModeDegradedFeatures().join('; ')}`
        );
      }
    });

    let authCleanupTimer: NodeJS.Timeout | null = null;

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      if (authCleanupTimer) {
        clearInterval(authCleanupTimer);
      }
      const forceTimer = setTimeout(() => {
        logStructured('warn', 'originzero_shutdown_forced_exit', {reason: 'drain_timeout_exceeded'});
        process.exit(1);
      }, 10_000);
      forceTimer.unref?.();

      // Stop accepting new connections and allow in-flight requests to drain cleanly before closing pools.
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeIdleConnections?.();
      });

      if (initialized) {
        initialized.registry.scheduler.stop();
        initialized.temporalScheduler.stop();
        initialized.connectorScheduler.stop();
        initialized.monitoringScheduler.stop();
        await Promise.allSettled([
          initialized.ingestionQueue.close(),
          initialized.mcpServer.close(),
          initialized.engine.close(),
          initialized.customerAuth.close(),
          initialized.tenantRateLimiter.close(),
          initialized.waitlistRateLimiter.close(),
        ]);
      }
      await closeDatabase().catch(() => {});
      clearTimeout(forceTimer);
      process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());

    appPromise
      .then(async ({engine, config}) => {
        try {
          await getDatabase().cleanupExpiredAuthState();
        } catch (err) {
          logStructured('warn', 'auth_cleanup_startup_failed', {
            error: err instanceof Error ? err.message : 'Unknown DB error',
          });
        }
        authCleanupTimer = setInterval(() => {
          void Promise.resolve(getDatabase().cleanupExpiredAuthState()).catch((err) => {
            logStructured('warn', 'auth_cleanup_interval_failed', {
              error: err instanceof Error ? err.message : 'Unknown DB error',
            });
          });
        }, 6 * 60 * 60 * 1000);
        authCleanupTimer.unref?.();

        const summary = getSanitizedConfigSummary(config, {
          cacheBackend: engine.ghost.getBackendMode(),
          browserMode: engine.browserRenderer.mode,
        });
        logStructured('info', 'originzero_startup', summary);
        if (config.isProduction && !config.auth.adminKey) {
          logStructured('warn', 'originzero_production_no_admin_key', {
            note: 'ORIGINZERO_ADMIN_KEY unset in production; API key minting and DB backups remain disabled fail-closed.',
          });
        }
        if (config.isProduction && config.auth.sessionSecretSource === 'generated_ephemeral') {
          logStructured('warn', 'originzero_production_ephemeral_session_secret', {
            note: 'ORIGINZERO_SESSION_SECRET unset in production; using ephemeral in-memory CSPRNG secret. Set ORIGINZERO_SESSION_SECRET in Cloud Run/host secrets to persist sessions across restarts and instances.',
          });
        }
        if (config.isProduction && !process.env.ORIGINZERO_API_SECRET?.trim()) {
          logStructured('warn', 'originzero_production_api_secret_fallback', {
            note: 'ORIGINZERO_API_SECRET unset in production; API key HMAC falls back to session/ephemeral secret. Set a dedicated ORIGINZERO_API_SECRET for persistent API keys.',
          });
        }
      })
      .catch(async (err) => {
        initFailed = true;
        if (authCleanupTimer) {
          clearInterval(authCleanupTimer);
        }
        console.error('Fatal startup error in OriginZero:', err instanceof Error ? err.message : err);
        await closeDatabase().catch(() => {});
        httpServer.close();
        process.exit(1);
      });
  } catch (err) {
    console.error('Fatal startup error in OriginZero:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
