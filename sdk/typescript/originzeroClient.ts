/**
 * OriginZero Official TypeScript SDK (Public v1 Endpoints Only).
 *
 * Covers: Web Retrieval, Cited Research, Raw Vault, Knowledge Spaces, Hybrid Retrieval,
 * BYOM & AI Workspaces, Universal Connectors, Training/Evaluation, Temporal Monitoring,
 * Observability, and Commercial Usage/Quotas/Billing.
 *
 * Explicitly excludes administrative, operator, or internal infrastructure routes.
 */

export interface OriginZeroClientConfig {
  baseUrl: string;
  apiKey: string;
  projectId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface OriginZeroRateLimitInfo {
  limit?: number;
  remaining?: number;
  resetEpochSec?: number;
}

export class OriginZeroApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, status: number, code = 'API_ERROR', retryable = false) {
    super(message);
    this.name = 'OriginZeroApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export class OriginZeroClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly projectId?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  public lastRateLimit: OriginZeroRateLimitInfo | null = null;

  constructor(config: OriginZeroClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.projectId = config.projectId;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    opts: {body?: unknown; idempotencyKey?: string; query?: Record<string, string | number | undefined>} = {}
  ): Promise<T> {
    const qs = new URLSearchParams();
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== '') qs.set(k, String(v));
      }
    }
    const queryStr = qs.toString() ? `?${qs.toString()}` : '';
    const url = `${this.baseUrl}${path}${queryStr}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    };
    if (opts.idempotencyKey) {
      headers['Idempotency-Key'] = opts.idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await this.fetchImpl(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });

      const limit = Number(resp.headers.get('x-ratelimit-limit'));
      const remaining = Number(resp.headers.get('x-ratelimit-remaining'));
      const reset = Number(resp.headers.get('x-ratelimit-reset'));
      if (Number.isFinite(limit) || Number.isFinite(remaining)) {
        this.lastRateLimit = {
          limit: Number.isFinite(limit) ? limit : undefined,
          remaining: Number.isFinite(remaining) ? remaining : undefined,
          resetEpochSec: Number.isFinite(reset) ? reset : undefined,
        };
      }

      const payload = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok) {
        throw new OriginZeroApiError(
          payload?.error || `OriginZero HTTP ${resp.status}`,
          resp.status,
          payload?.code || 'API_ERROR',
          Boolean(payload?.retryable)
        );
      }
      return payload as T;
    } finally {
      clearTimeout(timer);
    }
  }

  // 1. Web Retrieval & Research
  retrieveUrl(params: {
    url: string;
    policy?: 'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness';
    bypassCache?: boolean;
    allowBrowser?: boolean;
    maxAgeSeconds?: number;
    projectId?: string;
  }) {
    return this.request<any>('POST', '/api/retrieve', {
      body: {
        ...params,
        projectId: params.projectId ?? this.projectId,
      },
    });
  }

  research(params: {question: string; urls: string[]}) {
    return this.request<any>('POST', '/api/research', {body: params});
  }

  // 2. Knowledge Vault & Spaces
  listVaultArtifacts() {
    return this.request<any>('GET', '/api/model-intelligence/vault/artifacts');
  }

  listSpaces() {
    return this.request<any>('GET', '/api/model-intelligence/spaces');
  }

  createSpace(params: {name: string; description?: string; visibility?: string; projectId?: string}) {
    return this.request<any>('POST', '/api/model-intelligence/spaces', {
      body: {...params, projectId: params.projectId ?? this.projectId},
    });
  }

  // 3. Hybrid Retrieval & Evidence
  searchHybrid(params: {
    query: string;
    spaceIds?: string[];
    mode?: 'hybrid' | 'keyword' | 'semantic' | 'structured';
    topK?: number;
  }) {
    return this.request<any>('POST', '/api/model-intelligence/retrieval/search', {body: params});
  }

  buildRetrievalContext(params: {query: string; spaceIds?: string[]; maxTokens?: number}) {
    return this.request<any>('POST', '/api/model-intelligence/retrieval/context', {body: params});
  }

  getEvidence(evidenceId: string) {
    return this.request<any>('GET', `/api/model-intelligence/retrieval/evidence/${encodeURIComponent(evidenceId)}`);
  }

  // 4. BYOM & AI Workspace
  listModels() {
    return this.request<any>('GET', '/api/model-intelligence/models');
  }

  listWorkspaces() {
    return this.request<any>('GET', '/api/model-intelligence/workspaces');
  }

  chatWorkspace(workspaceId: string, params: {message: string; conversationId?: string; topK?: number}) {
    return this.request<any>(
      'POST',
      `/api/model-intelligence/workspaces/${encodeURIComponent(workspaceId)}/chat`,
      {body: params}
    );
  }

  // 5. Connectors
  listConnectorCatalog() {
    return this.request<any>('GET', '/api/model-intelligence/connectors/catalog');
  }

  listConnectors() {
    return this.request<any>('GET', '/api/model-intelligence/connectors');
  }

  syncConnector(connectorId: string, params: {mode?: 'incremental' | 'full'} = {}) {
    return this.request<any>(
      'POST',
      `/api/model-intelligence/connectors/${encodeURIComponent(connectorId)}/sync`,
      {body: params}
    );
  }

  // 6. Training Datasets & Evaluation
  listDatasets() {
    return this.request<any>('GET', '/api/model-intelligence/datasets');
  }

  runEvaluation(params: {datasetId: string; modelId: string; name?: string}) {
    return this.request<any>('POST', '/api/model-intelligence/evaluation/runs', {body: params});
  }

  // 7. Temporal Monitoring & ModelOps Observability
  captureSnapshot(params: {url: string; policy?: string}) {
    return this.request<any>('POST', '/api/temporal/snapshot', {body: params});
  }

  compareSnapshots(params: {previousSnapshotId?: string; currentSnapshotId?: string; url?: string}) {
    return this.request<any>('POST', '/api/temporal/compare', {body: params});
  }

  getObservabilityOverview() {
    return this.request<any>('GET', '/api/model-intelligence/observability/overview');
  }

  // 8. Commercial Onboarding, Metering, Quotas & Billing
  getOnboarding() {
    return this.request<any>('GET', '/api/commercial/onboarding');
  }

  listPlans() {
    return this.request<any>('GET', '/api/commercial/plans');
  }

  getSubscription() {
    return this.request<any>('GET', '/api/commercial/subscription');
  }

  getUsageBreakdown(periodKey?: string) {
    return this.request<any>('GET', '/api/commercial/usage', {query: {periodKey}});
  }

  recordUsageEvent(params: {
    usageCategory: string;
    operationId: string;
    idempotencyKey: string;
    quantity?: number;
    projectId?: string;
    providerName?: string;
    enforceQuota?: boolean;
  }) {
    return this.request<any>('POST', '/api/commercial/usage/events', {
      body: {...params, projectId: params.projectId ?? this.projectId},
      idempotencyKey: params.idempotencyKey,
    });
  }

  checkQuota(params: {
    projectedRequests?: number;
    projectedTokens?: number;
    projectedStorageBytes?: number;
    projectedSpendCents?: number;
  }) {
    return this.request<any>('POST', '/api/commercial/quotas/check', {body: params});
  }

  listInvoices() {
    return this.request<any>('GET', '/api/commercial/invoices');
  }
}
