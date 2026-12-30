/**
 * OriginZero Model Intelligence — Phase 6 Universal Connector Framework Types.
 */

export type ConnectorCategory =
  | 'cloud_storage'
  | 'communication'
  | 'knowledge_management'
  | 'software_development'
  | 'databases'
  | 'business_systems'
  | 'research'
  | 'regulatory'
  | 'community'
  | 'media';

export type ConnectorAuthType =
  | 'oauth2'
  | 'api_token'
  | 'pat'
  | 'bearer'
  | 'basic'
  | 'db_credentials'
  | 'service_account'
  | 'none';

export type ConnectorStatus =
  | 'available'
  | 'configured'
  | 'connected'
  | 'synchronizing'
  | 'failed'
  | 'disconnected';

export type SyncMode = 'full' | 'incremental';

export type DeletionPolicy =
  | 'archive'
  | 'remove_from_spaces'
  | 'retain_history'
  | 'require_admin_review';

export type PermissionPolicy =
  | 'sync_strict'
  | 'admin_only_if_unknown'
  | 'space_default';

export type SyncJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'dead_letter';

export interface ConnectorConfigField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'password' | 'number' | 'select' | 'boolean' | 'textarea';
  required: boolean;
  placeholder?: string;
  description?: string;
  options?: string[];
}

export interface ConnectorManifest {
  connectorId: string;
  provider: string;
  category: ConnectorCategory;
  displayName: string;
  version: string;
  implemented: boolean;
  requiresCustomerConfig: boolean;
  description: string;
  authTypes: ConnectorAuthType[];
  defaultAuthType: ConnectorAuthType;
  oauthScopes?: string[];
  oauthAuthorizeUrl?: string;
  oauthTokenUrl?: string;
  supportedResourceTypes: string[];
  supportedSyncModes: SyncMode[];
  supportsPermissionsSync: boolean;
  permissionNotes: string;
  rateLimitInfo: {
    requestsPerMinute: number;
    maxConcurrency: number;
    requestsPerSecond?: number;
  };
  license?: string;
  featureFlag?: string;
  requiredConfigFields: ConnectorConfigField[];
  supportedWebhookEvents: string[];
}

export interface ConnectorSecretPayload {
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  expiresAt?: string;
  scopes?: string[];
  apiToken?: string;
  username?: string;
  password?: string;
  connectionString?: string;
  clientId?: string;
  clientSecret?: string;
  serviceAccountJson?: string;
  webhookSecret?: string;
  extra?: Record<string, string>;
}

export interface ConnectorCheckpoint {
  scopeKey: string;
  cursorValue: string | null;
  changeToken: string | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

export interface DiscoveredResource {
  externalResourceId: string;
  resourceType: string;
  name: string;
  sourceUrl: string | null;
  sourceOwner: string | null;
  sourceModifiedAt: string | null;
  etag: string | null;
  mimeType: string | null;
  byteSize: number | null;
  parentId?: string | null;
  metadata: Record<string, unknown>;
}

export interface FetchedResource {
  externalResourceId: string;
  resourceType: string;
  filename: string;
  mimeType: string;
  content: Buffer;
  sourceUrl: string | null;
  sourceOwner: string | null;
  sourceModifiedAt: string | null;
  etag: string | null;
  metadata: Record<string, unknown>;
}

export interface ResourceChangeEvent {
  type: 'upsert' | 'delete';
  externalResourceId: string;
  resource?: DiscoveredResource;
}

export interface SourcePermissionEntry {
  externalResourceId: string;
  principalType: 'user' | 'group' | 'domain' | 'public' | 'role';
  principalId: string;
  principalDisplay: string | null;
  sourceRole: string;
  mappedAccessLevel: 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';
}

export interface ConnectorRuntimeContext {
  connectorId: string;
  tenantId: string;
  projectId: string | null;
  config: Record<string, unknown>;
  secret: ConnectorSecretPayload;
  checkpoint: ConnectorCheckpoint | null;
  selectedResourceIds: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResourceBytes?: number;
  maxResourcesPerSync?: number;
}

export interface OriginZeroConnector {
  getManifest(): ConnectorManifest;
  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType): {
    valid: boolean;
    error?: string;
  };
  connect?(
    ctx: ConnectorRuntimeContext
  ): Promise<{connected: boolean; metadata?: Record<string, unknown>; error?: string}>;
  disconnect?(ctx: ConnectorRuntimeContext): Promise<void>;
  testConnection(
    ctx: ConnectorRuntimeContext
  ): Promise<{ok: boolean; latencyMs: number; details?: Record<string, unknown>; error?: string}>;
  discoverResources(
    ctx: ConnectorRuntimeContext,
    options?: {limit?: number; cursor?: string | null}
  ): Promise<{resources: DiscoveredResource[]; nextCursor: string | null}>;
  listResources(
    ctx: ConnectorRuntimeContext,
    options?: {limit?: number; cursor?: string | null}
  ): Promise<{resources: DiscoveredResource[]; nextCursor: string | null}>;
  fetchResource(
    ctx: ConnectorRuntimeContext,
    externalResourceId: string,
    hint?: DiscoveredResource
  ): Promise<FetchedResource>;
  fetchResourceChanges(
    ctx: ConnectorRuntimeContext,
    checkpoint: ConnectorCheckpoint | null
  ): Promise<{
    changes: ResourceChangeEvent[];
    nextCheckpoint: Omit<ConnectorCheckpoint, 'updatedAt'> | null;
  }>;
  getPermissions(
    ctx: ConnectorRuntimeContext,
    externalResourceId: string
  ): Promise<{supported: boolean; entries: SourcePermissionEntry[]; note?: string}>;
  getCheckpoint?(ctx: ConnectorRuntimeContext): Promise<ConnectorCheckpoint | null>;
  updateCheckpoint?(
    ctx: ConnectorRuntimeContext,
    next: Omit<ConnectorCheckpoint, 'updatedAt'>
  ): Promise<void>;
  exchangeOAuthCode?(input: {
    code: string;
    redirectUri: string;
    config: Record<string, unknown>;
    clientId: string;
    clientSecret: string;
    codeVerifier?: string | null;
  }): Promise<ConnectorSecretPayload>;
  refreshOAuthToken?(input: {
    refreshToken: string;
    config: Record<string, unknown>;
    clientId?: string;
    clientSecret?: string;
  }): Promise<ConnectorSecretPayload>;
  verifyWebhookSignature?(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    webhookSecret: string;
  }): {valid: boolean; eventType: string; deliveryId: string; error?: string};
}

export interface ConnectorRecord {
  connectorId: string;
  tenantId: string;
  projectId: string | null;
  provider: string;
  category: ConnectorCategory;
  displayName: string;
  connectorVersion: string;
  authType: ConnectorAuthType;
  status: ConnectorStatus;
  credentialId: string | null;
  credentialMaskedPreview: string | null;
  credentialStatus: 'active' | 'revoked' | 'none';
  credentialExpiresAt: string | null;
  webhookConfigured: boolean;
  config: Record<string, unknown>;
  destinationSpaceIds: string[];
  selectedResourceIds: string[];
  syncMode: SyncMode;
  syncIntervalSeconds: number;
  nextSyncAt: string | null;
  deletionPolicy: DeletionPolicy;
  permissionPolicy: PermissionPolicy;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorResourceRecord {
  id: string;
  tenantId: string;
  connectorId: string;
  externalResourceId: string;
  resourceType: string;
  name: string;
  sourceUrl: string | null;
  sourceOwner: string | null;
  sourceModifiedAt: string | null;
  etag: string | null;
  contentSha256: string | null;
  artifactId: string | null;
  latestVersionId: string | null;
  latestExtractionId: string | null;
  syncStatus: 'active' | 'deleted' | 'skipped' | 'error';
  metadata: Record<string, unknown>;
  lastImportedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncJobRecord {
  jobId: string;
  tenantId: string;
  projectId: string | null;
  connectorId: string;
  triggerType: 'manual' | 'scheduled' | 'webhook';
  syncMode: SyncMode;
  status: SyncJobStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  cancelRequested: boolean;
  discoveredCount: number;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  deletedCount: number;
  failedCount: number;
  errorSummary: string | null;
  deadLetterReason: string | null;
  details: Record<string, unknown>;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ConnectorPermissionRecord {
  permissionId: string;
  tenantId: string;
  connectorId: string;
  externalResourceId: string;
  principalType: string;
  principalId: string;
  principalDisplay: string | null;
  sourceRole: string;
  mappedAccessLevel: string;
  syncedAt: string;
}

export class ConnectorError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    statusCode = 500,
    code = 'CONNECTOR_ERROR',
    retryable = false,
    retryAfterMs?: number
  ) {
    super(message);
    this.name = 'ConnectorError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}
