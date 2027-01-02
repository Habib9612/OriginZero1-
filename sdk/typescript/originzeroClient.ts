/**
 * OriginZero Official TypeScript SDK (Public v1 Endpoints Only).
 *
 * Covers: Web Retrieval, Cited Research, Raw Vault, Async Ingestion, Knowledge Spaces,
 * Hybrid Retrieval & Embeddings Status, BYOM & AI Workspaces, Universal Connectors,
 * Training/Evaluation, Temporal Monitoring, Observability, Commercial Usage/Quotas/Billing,
 * and Global Intelligence Engine (Ontology, Entities, Knowledge Graph, Verification).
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
    opts: {
      body?: unknown;
      formData?: FormData;
      idempotencyKey?: string;
      query?: Record<string, string | number | boolean | undefined>;
    } = {}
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
    };
    if (!opts.formData) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts.idempotencyKey) {
      headers['Idempotency-Key'] = opts.idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await this.fetchImpl(url, {
        method,
        headers,
        body: opts.formData
          ? opts.formData
          : opts.body !== undefined
            ? JSON.stringify(opts.body)
            : undefined,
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

  // 2. Knowledge Vault, Async Ingestion & Spaces
  getVaultCapabilities() {
    return this.request<any>('GET', '/api/model-intelligence/vault/capabilities');
  }

  uploadVaultFile(params: {
    file: Blob | File;
    filename: string;
    projectId?: string;
    sourceType?: string;
    sourceId?: string;
  }) {
    const form = new FormData();
    const effectiveProject = params.projectId ?? this.projectId;
    if (effectiveProject) form.append('projectId', effectiveProject);
    if (params.sourceType) form.append('sourceType', params.sourceType);
    if (params.sourceId) form.append('sourceId', params.sourceId);
    form.append('file', params.file, params.filename);
    return this.request<any>('POST', '/api/model-intelligence/vault/upload', {formData: form});
  }

  listVaultArtifacts(params?: {
    projectId?: string;
    search?: string;
    category?: string;
    status?: 'active' | 'archived' | 'all';
    limit?: number;
  }) {
    return this.request<any>('GET', '/api/model-intelligence/vault/artifacts', {
      query: params,
    });
  }

  getVaultArtifact(artifactId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/vault/artifacts/${encodeURIComponent(artifactId)}`
    );
  }

  getVaultArtifactVersions(artifactId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/vault/artifacts/${encodeURIComponent(artifactId)}/versions`
    );
  }

  deleteVaultArtifact(artifactId: string, mode: 'delete' | 'archive' = 'delete') {
    return this.request<any>(
      'DELETE',
      `/api/model-intelligence/vault/artifacts/${encodeURIComponent(artifactId)}`,
      {query: mode === 'archive' ? {mode: 'archive'} : undefined}
    );
  }

  listIngestionJobs(limit?: number) {
    return this.request<{enabled: boolean; jobs: any[]}>(
      'GET',
      '/api/model-intelligence/ingestion/jobs',
      {query: {limit}}
    );
  }

  getIngestionJob(jobId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/ingestion/jobs/${encodeURIComponent(jobId)}`
    );
  }

  listSpaces() {
    return this.request<any>('GET', '/api/model-intelligence/spaces');
  }

  createSpace(params: {name: string; description?: string; visibility?: string; projectId?: string}) {
    return this.request<any>('POST', '/api/model-intelligence/spaces', {
      body: {...params, projectId: params.projectId ?? this.projectId},
    });
  }

  getSpace(spaceId: string) {
    return this.request<any>('GET', `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}`);
  }

  updateSpace(spaceId: string, patch: {name?: string; description?: string; visibility?: string}) {
    return this.request<any>('PATCH', `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}`, {
      body: patch,
    });
  }

  deleteSpace(spaceId: string) {
    return this.request<any>('DELETE', `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}`);
  }

  listSpaceDocuments(spaceId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}/documents`
    );
  }

  addSpaceDocument(spaceId: string, params: {artifactId: string; artifactVersionId?: string}) {
    return this.request<any>(
      'POST',
      `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}/documents`,
      {body: params}
    );
  }

  getSpacePermissions(spaceId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}/permissions`
    );
  }

  getSpaceGovernance(spaceId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/spaces/${encodeURIComponent(spaceId)}/governance`
    );
  }

  // 3. Hybrid Retrieval, Embeddings Status & Evidence
  getRetrievalCapabilities() {
    return this.request<any>('GET', '/api/model-intelligence/retrieval/capabilities');
  }

  searchHybrid(params: {
    query: string;
    spaceIds?: string[];
    mode?: 'hybrid' | 'keyword' | 'semantic' | 'structured';
    topK?: number;
  }) {
    return this.request<any>('POST', '/api/model-intelligence/retrieval/search', {body: params});
  }

  searchLexical(params: {query: string; spaceIds?: string[]; topK?: number}) {
    return this.request<any>('POST', '/api/model-intelligence/retrieval/search/lexical', {
      body: params,
    });
  }

  searchSemantic(params: {query: string; spaceIds?: string[]; topK?: number}) {
    return this.request<any>('POST', '/api/model-intelligence/retrieval/search/semantic', {
      body: params,
    });
  }

  runIndexing(params: {
    artifactId: string;
    artifactVersionId: string;
    extractionId: string;
    artifactFilename: string;
    artifactCategory?: string;
  }) {
    return this.request<any>('POST', '/api/model-intelligence/indexing/run', {body: params});
  }

  getIndexingStatus(jobId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/indexing/status/${encodeURIComponent(jobId)}`
    );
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
  listConnectorCatalog(params?: {includePlanned?: boolean; category?: string}) {
    return this.request<any>('GET', '/api/model-intelligence/connectors/catalog', {query: params});
  }

  listConnectors(params?: {provider?: string}) {
    return this.request<any>('GET', '/api/model-intelligence/connectors', {query: params});
  }

  createConnector(params: {
    provider: string;
    displayName: string;
    authType?: string;
    config?: Record<string, unknown>;
    secret?: string | null;
    webhookSecret?: string | null;
    destinationSpaceIds?: string[];
    selectedResourceIds?: string[];
    syncMode?: string;
    syncIntervalSeconds?: number;
    projectId?: string;
  }) {
    return this.request<any>('POST', '/api/model-intelligence/connectors', {
      body: {...params, projectId: params.projectId ?? this.projectId},
    });
  }

  getConnector(connectorId: string) {
    return this.request<any>(
      'GET',
      `/api/model-intelligence/connectors/${encodeURIComponent(connectorId)}`
    );
  }

  updateConnector(connectorId: string, patch: Record<string, unknown>) {
    return this.request<any>(
      'PATCH',
      `/api/model-intelligence/connectors/${encodeURIComponent(connectorId)}`,
      {body: patch}
    );
  }

  deleteConnector(connectorId: string) {
    return this.request<any>(
      'DELETE',
      `/api/model-intelligence/connectors/${encodeURIComponent(connectorId)}`
    );
  }

  listConnectorDeadLetter(connectorId?: string) {
    return this.request<any>('GET', '/api/model-intelligence/connectors/dead-letter', {
      query: {connectorId},
    });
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

  // 9. Global Intelligence Engine (opt-in beta: ORIGINZERO_GIE_ENABLED=true)
  getGieStatus() {
    return this.request<{
      enabled: boolean;
      phase: string;
      capabilities: string[];
      deferredCapabilities: string[];
    }>('GET', '/api/v1/gie/status');
  }

  listOntologies() {
    return this.request<{ontologies: any[]}>('GET', '/api/v1/gie/ontologies');
  }

  getOntology(ontologyId: string) {
    return this.request<any>('GET', `/api/v1/gie/ontologies/${encodeURIComponent(ontologyId)}`);
  }

  listOntologyVersions(ontologyId: string) {
    return this.request<{versions: any[]}>(
      'GET',
      `/api/v1/gie/ontologies/${encodeURIComponent(ontologyId)}/versions`
    );
  }

  listSourcePolicies() {
    return this.request<{policies: any[]}>('GET', '/api/v1/gie/sources/policies');
  }

  listEntities(params?: {limit?: number; includeGlobal?: boolean; entityTypeUri?: string}) {
    return this.request<{entities: any[]}>('GET', '/api/v1/gie/entities', {query: params});
  }

  createEntity(params: {
    entityTypeUri: string;
    canonicalName: string;
    ontologyId?: string;
    language?: string;
    description?: string;
    attributes?: Record<string, unknown>;
  }) {
    return this.request<{entity: any}>('POST', '/api/v1/gie/entities', {body: params});
  }

  getEntity(entityId: string) {
    return this.request<{entity: any}>(
      'GET',
      `/api/v1/gie/entities/${encodeURIComponent(entityId)}`
    );
  }

  normalizeEntityName(params: {name: string; language?: string}) {
    return this.request<any>('POST', '/api/v1/gie/entities/normalize', {body: params});
  }

  resolveEntity(params: {
    mentionText: string;
    entityTypeUri?: string;
    language?: string;
    ontologyId?: string;
    context?: Record<string, unknown>;
  }) {
    return this.request<{resolution: any}>('POST', '/api/v1/gie/entities/resolve', {body: params});
  }

  listEntityReviews(params?: {
    status?: 'pending' | 'approved' | 'rejected' | 'deferred';
    limit?: number;
  }) {
    return this.request<{reviews: any[]}>('GET', '/api/v1/gie/entities/reviews', {query: params});
  }

  decideEntityReview(
    reviewId: string,
    params: {status: 'approved' | 'rejected' | 'deferred'; notes?: string}
  ) {
    return this.request<{review: any}>(
      'POST',
      `/api/v1/gie/entities/reviews/${encodeURIComponent(reviewId)}/decide`,
      {body: params}
    );
  }

  listRelationshipCandidates(params?: {status?: string; limit?: number}) {
    return this.request<{candidates: any[]}>('GET', '/api/v1/gie/relationships/candidates', {
      query: params,
    });
  }

  listRelationshipReviews(params?: {
    status?: 'pending' | 'approved' | 'rejected' | 'deferred';
    limit?: number;
  }) {
    return this.request<{reviews: any[]}>('GET', '/api/v1/gie/relationships/reviews', {
      query: params,
    });
  }

  decideRelationshipReview(
    reviewId: string,
    params: {status: 'approved' | 'rejected' | 'deferred'; notes?: string}
  ) {
    return this.request<any>(
      'POST',
      `/api/v1/gie/relationships/reviews/${encodeURIComponent(reviewId)}/decide`,
      {body: params}
    );
  }

  getEntityRelationships(
    entityId: string,
    params?: {
      direction?: 'outgoing' | 'incoming' | 'both';
      predicateKeys?: string;
      asOf?: string;
      includeEvidence?: boolean;
      includeDeprecated?: boolean;
      limit?: number;
      offset?: number;
    }
  ) {
    return this.request<{relationships: any[]; count: number}>(
      'GET',
      `/api/v1/gie/relationships/entity/${encodeURIComponent(entityId)}`,
      {query: params}
    );
  }

  getRelationship(assertionId: string) {
    return this.request<{assertion: any}>(
      'GET',
      `/api/v1/gie/relationships/${encodeURIComponent(assertionId)}`
    );
  }

  traverseGraph(params: {
    startEntityId: string;
    maxDepth?: number;
    maxNodes?: number;
    maxRelationships?: number;
    timeoutMs?: number;
    verificationStatuses?: string[];
  }) {
    return this.request<any>('POST', '/api/v1/gie/graph/traverse', {body: params});
  }

  submitClaim(params: Record<string, unknown>) {
    return this.request<any>('POST', '/api/v1/gie/verification/claims', {body: params});
  }

  listClaims(params?: {
    status?: string;
    predicateKey?: string;
    subjectEntityId?: string;
    limit?: number;
  }) {
    return this.request<{claims: any[]; count: number}>('GET', '/api/v1/gie/verification/claims', {
      query: params,
    });
  }

  getClaim(claimId: string) {
    return this.request<{claim: any}>(
      'GET',
      `/api/v1/gie/verification/claims/${encodeURIComponent(claimId)}`
    );
  }

  reassessClaim(claimId: string, params: {reason?: string; additionalEvidence?: any[]} = {}) {
    return this.request<any>(
      'POST',
      `/api/v1/gie/verification/claims/${encodeURIComponent(claimId)}/verify`,
      {body: params}
    );
  }

  listContradictions(params?: {onlyTrue?: boolean; limit?: number}) {
    return this.request<{contradictions: any[]}>(
      'GET',
      '/api/v1/gie/verification/contradictions',
      {query: params}
    );
  }

  listSourceAssessments(params?: {sourceId?: string; limit?: number}) {
    return this.request<{sourceAssessments: any[]}>('GET', '/api/v1/gie/verification/sources', {
      query: params,
    });
  }

  listVerificationReviews(params?: {
    claimId?: string;
    status?: 'pending' | 'approved' | 'rejected' | 'deferred';
    limit?: number;
  }) {
    return this.request<{reviews: any[]}>('GET', '/api/v1/gie/verification/reviews', {
      query: params,
    });
  }

  decideVerificationReview(
    reviewId: string,
    params: {decision: 'approved' | 'rejected' | 'deferred'; reason: string}
  ) {
    return this.request<any>(
      'POST',
      `/api/v1/gie/verification/reviews/${encodeURIComponent(reviewId)}/decide`,
      {body: params}
    );
  }

  runReasoning(params: {
    claimIds?: string[];
    ruleIds?: string[];
    ontologyId?: string;
    includeRelationshipsForEntityId?: string;
    maxDerivations?: number;
  }) {
    return this.request<any>('POST', '/api/v1/gie/verification/reasoning/derive', {body: params});
  }

  listDerivations(limit?: number) {
    return this.request<{derivations: any[]}>(
      'GET',
      '/api/v1/gie/verification/reasoning/derivations',
      {query: {limit}}
    );
  }

  // ── GIE-06 Ontology Alignment & Promotion ─────────────────────────────────

  computeAlignments(ontologyId: string) {
    return this.request<{ontologyId: string; sourceVersionId: string; proposals: any[]}>(
      'POST',
      `/api/v1/gie/ontologies/${encodeURIComponent(ontologyId)}/alignments/compute`
    );
  }

  listAlignments(params?: {ontologyId?: string; status?: 'pending' | 'accepted' | 'rejected'; limit?: number}) {
    return this.request<{proposals: any[]}>('GET', '/api/v1/gie/alignments', {query: params});
  }

  decideAlignment(proposalId: string, params: {decision: 'accepted' | 'rejected'; reason?: string}) {
    return this.request<{proposal: any; publishedVersion: any | null}>(
      'POST',
      `/api/v1/gie/alignments/${encodeURIComponent(proposalId)}/decide`,
      {body: params}
    );
  }

  createPromotion(
    ontologyId: string,
    params: {
      typeUris: string[];
      targetLevel: 'domain' | 'core';
      targetDomainKey?: string | null;
      justification: string;
    }
  ) {
    return this.request<{promotion: any}>(
      'POST',
      `/api/v1/gie/ontologies/${encodeURIComponent(ontologyId)}/promotions`,
      {body: params}
    );
  }

  listPromotions(params?: {status?: 'pending' | 'approved' | 'rejected' | 'merged'; limit?: number}) {
    return this.request<{promotions: any[]}>('GET', '/api/v1/gie/promotions', {query: params});
  }

  getPromotion(requestId: string) {
    return this.request<{promotion: any}>(
      'GET',
      `/api/v1/gie/promotions/${encodeURIComponent(requestId)}`
    );
  }

  reviewPromotion(
    requestId: string,
    params: {decision: 'approved' | 'rejected'; targetOntologyId?: string; reason?: string}
  ) {
    return this.request<any>(
      'POST',
      `/api/v1/gie/promotions/${encodeURIComponent(requestId)}/review`,
      {body: params}
    );
  }

  // ── GIE-07 Global Acquisition & Signals ───────────────────────────────────

  runAcquisition(params: {
    sourceType: 'url' | 'document' | 'snapshot';
    sourceRef: string;
    html?: string;
    text?: string;
    feedXml?: string;
    retrievalLayer?: string;
    ontologyId?: string;
    minConfidence?: number;
  }) {
    return this.request<{run: any; signals: any[]; deduplicatedCount: number}>(
      'POST',
      '/api/v1/gie/acquisition/runs',
      {body: params}
    );
  }

  listAcquisitionRuns(limit?: number) {
    return this.request<{runs: any[]}>('GET', '/api/v1/gie/acquisition/runs', {query: {limit}});
  }

  getAcquisitionRun(runId: string) {
    return this.request<{run: any; signals: any[]}>(
      'GET',
      `/api/v1/gie/acquisition/runs/${encodeURIComponent(runId)}`
    );
  }

  listSignals(params?: {
    status?: 'pending' | 'proposed' | 'rejected' | 'accepted';
    type?: 'entity' | 'relationship' | 'claim';
    limit?: number;
  }) {
    return this.request<{signals: any[]}>('GET', '/api/v1/gie/acquisition/signals', {
      query: params,
    });
  }

  proposeSignal(signalId: string) {
    return this.request<{signal: any; queue: string; reviewRefId: string}>(
      'POST',
      `/api/v1/gie/acquisition/signals/${encodeURIComponent(signalId)}/propose`
    );
  }

  rejectSignal(signalId: string, reason?: string) {
    return this.request<{signal: any}>(
      'POST',
      `/api/v1/gie/acquisition/signals/${encodeURIComponent(signalId)}/reject`,
      {body: {reason}}
    );
  }

  getAcquisitionStats() {
    return this.request<{stats: any}>('GET', '/api/v1/gie/acquisition/stats');
  }

  // ── Fine-Tuning & Evaluation Recommendations ────────────────────────────────

  listFinetuneJobs(datasetId?: string) {
    return this.request<{enabled: boolean; jobs: any[]; compatibleModels: any[]}>(
      'GET',
      '/api/model-intelligence/finetuning/jobs',
      {query: {datasetId}}
    );
  }

  createFinetuneJob(params: {
    datasetId: string;
    versionId?: string;
    modelId?: string;
    provider?: string;
    baseModel?: string;
    suffix?: string;
    hyperparameters?: {
      nEpochs?: number | 'auto';
      batchSize?: number | 'auto';
      learningRateMultiplier?: number | 'auto';
    };
  }) {
    return this.request<{job: any}>('POST', '/api/model-intelligence/finetuning/jobs', {
      body: params,
    });
  }

  getFinetuneJob(jobId: string, sync = true) {
    return this.request<{job: any}>(
      'GET',
      `/api/model-intelligence/finetuning/jobs/${encodeURIComponent(jobId)}`,
      {query: {sync: sync ? 'true' : 'false'}}
    );
  }

  cancelFinetuneJob(jobId: string) {
    return this.request<{job: any}>(
      'POST',
      `/api/model-intelligence/finetuning/jobs/${encodeURIComponent(jobId)}/cancel`
    );
  }

  listEvaluationRecommendations() {
    return this.request<{recommendations: any[]}>(
      'GET',
      '/api/model-intelligence/evaluation/recommendations'
    );
  }

  // ── ModelOps Monitoring, Alerts & Diagnostics ───────────────────────────────

  listMonitoringRules() {
    return this.request<{rules: any[]}>('GET', '/api/model-intelligence/monitoring/rules');
  }

  runMonitoringRule(ruleId: string) {
    return this.request<{run: any}>(
      'POST',
      `/api/model-intelligence/monitoring/rules/${encodeURIComponent(ruleId)}/run`
    );
  }

  listAlerts(status?: string) {
    return this.request<{alerts: any[]}>('GET', '/api/model-intelligence/alerts', {
      query: {status},
    });
  }

  acknowledgeAlert(alertId: string) {
    return this.request<any>(
      'POST',
      `/api/model-intelligence/alerts/${encodeURIComponent(alertId)}/acknowledge`
    );
  }

  resolveAlert(alertId: string) {
    return this.request<any>(
      'POST',
      `/api/model-intelligence/alerts/${encodeURIComponent(alertId)}/resolve`
    );
  }

  listDiagnostics(limit?: number) {
    return this.request<{reports: any[]}>('GET', '/api/model-intelligence/diagnostics', {
      query: {limit},
    });
  }

  analyzeDiagnostics(params: {
    projectId?: string | null;
    alertId?: string | null;
    lookbackHours?: number;
  } = {}) {
    return this.request<{report: any}>('POST', '/api/model-intelligence/diagnostics/analyze', {
      body: params,
    });
  }
}
