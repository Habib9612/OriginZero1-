/**
 * OriginZero Model Intelligence — Universal Connector Service.
 *
 * Orchestrates connector lifecycle, encrypted credential management, CSPRNG single-use
 * OAuth 2.0 authorization flows, connection verification, resource discovery, durable
 * sync execution (with retries, backoff, cancellation, partial failures, dead-lettering),
 * and replay-protected HMAC webhook processing.
 */
import crypto from 'node:crypto';
import {
  computeBackoffMs,
  validateOAuthRedirectUri,
} from './connectorGuard.ts';
import type {ConnectorRegistry} from './connectorRegistry.ts';
import {ConnectorSecretCrypto, redactSecretValues} from './connectorSecretCrypto.ts';
import type {ConnectorStore} from './connectorStore.ts';
import type {ConnectorIngestionPipeline} from './ingestionPipeline.ts';
import {
  emitObservedTrace,
  newCorrelationId,
  notifyMonitoringEvent,
  runWithCorrelation,
} from '../observability/telemetryHook.ts';
import {
  ConnectorError,
  type ConnectorAuthType,
  type ConnectorManifest,
  type ConnectorPermissionRecord,
  type ConnectorRecord,
  type ConnectorResourceRecord,
  type ConnectorRuntimeContext,
  type ConnectorSecretPayload,
  type DeletionPolicy,
  type DiscoveredResource,
  type PermissionPolicy,
  type SyncJobRecord,
  type SyncMode,
} from './types.ts';

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const VALID_DELETION_POLICIES = new Set<DeletionPolicy>([
  'archive',
  'remove_from_spaces',
  'retain_history',
  'require_admin_review',
]);

const VALID_PERMISSION_POLICIES = new Set<PermissionPolicy>([
  'sync_strict',
  'admin_only_if_unknown',
  'space_default',
]);

export class ConnectorService {
  readonly store: ConnectorStore;
  readonly registry: ConnectorRegistry;
  readonly crypto: ConnectorSecretCrypto;
  readonly pipeline: ConnectorIngestionPipeline;
  private readonly activeAbortControllers = new Map<string, AbortController>();

  constructor(options: {
    store: ConnectorStore;
    registry: ConnectorRegistry;
    crypto?: ConnectorSecretCrypto;
    pipeline: ConnectorIngestionPipeline;
  }) {
    this.store = options.store;
    this.registry = options.registry;
    this.crypto = options.crypto ?? new ConnectorSecretCrypto();
    this.pipeline = options.pipeline;
  }

  listCatalog(options?: {includePlanned?: boolean; category?: string}): ConnectorManifest[] {
    return this.registry.listCatalog(options);
  }

  private requireAdapter(provider: string) {
    const adapter = this.registry.getAdapter(provider);
    if (!adapter) {
      throw new ConnectorError(`Connector provider "${provider}" is not implemented.`, 404, 'CONNECTOR_NOT_FOUND');
    }
    return adapter;
  }

  private assertValidPolicies(input: {deletionPolicy?: DeletionPolicy; permissionPolicy?: PermissionPolicy}): void {
    if (input.deletionPolicy && !VALID_DELETION_POLICIES.has(input.deletionPolicy)) {
      throw new ConnectorError('Invalid deletionPolicy.', 400, 'INVALID_POLICY');
    }
    if (input.permissionPolicy && !VALID_PERMISSION_POLICIES.has(input.permissionPolicy)) {
      throw new ConnectorError('Invalid permissionPolicy.', 400, 'INVALID_POLICY');
    }
  }

  async createConnector(input: {
    tenantId: string;
    projectId?: string | null;
    provider: string;
    displayName: string;
    authType?: ConnectorAuthType;
    config?: Record<string, unknown>;
    secret?: ConnectorSecretPayload | null;
    webhookSecret?: string | null;
    destinationSpaceIds?: string[];
    selectedResourceIds?: string[];
    syncMode?: SyncMode;
    syncIntervalSeconds?: number;
    deletionPolicy?: DeletionPolicy;
    permissionPolicy?: PermissionPolicy;
    userId?: string | null;
    ipAddress?: string | null;
  }): Promise<ConnectorRecord> {
    const adapter = this.requireAdapter(input.provider);
    const manifest = adapter.getManifest();
    const authType = input.authType ?? manifest.defaultAuthType;
    const config = input.config ?? {};

    if (!manifest.authTypes.includes(authType)) {
      throw new ConnectorError(
        `Provider "${manifest.provider}" does not support auth type "${authType}".`,
        400,
        'UNSUPPORTED_AUTH_TYPE'
      );
    }
    this.assertValidPolicies({deletionPolicy: input.deletionPolicy, permissionPolicy: input.permissionPolicy});

    const validation = adapter.validateConfiguration(config, authType);
    if (!validation.valid) {
      throw new ConnectorError(validation.error || 'Invalid connector configuration.', 400, 'INVALID_CONFIG');
    }

    if (!input.displayName.trim()) {
      throw new ConnectorError('Display name is required.', 400, 'INVALID_NAME');
    }

    let credentialId: string | null = null;
    if (input.secret && Object.keys(input.secret).length > 0) {
      const enc = this.crypto.encryptSecret({
        tenantId: input.tenantId,
        provider: manifest.provider,
        payload: input.secret,
      });
      const saved = await this.store.saveCredential({
        tenantId: input.tenantId,
        provider: manifest.provider,
        authType,
        ciphertextB64: enc.ciphertextB64,
        ivB64: enc.ivB64,
        authTagB64: enc.authTagB64,
        keyVersion: enc.keyVersion,
        maskedPreview: enc.maskedPreview,
        scopes: input.secret.scopes ?? manifest.oauthScopes ?? [],
        expiresAt: input.secret.expiresAt ?? null,
        createdByUserId: input.userId ?? null,
      });
      credentialId = saved.credentialId;
    }

    let webhookSecretCredentialId: string | null = null;
    if (input.webhookSecret?.trim()) {
      const encW = this.crypto.encryptSecret({
        tenantId: input.tenantId,
        provider: `${manifest.provider}:webhook`,
        payload: {webhookSecret: input.webhookSecret.trim()},
      });
      const savedW = await this.store.saveCredential({
        tenantId: input.tenantId,
        provider: `${manifest.provider}:webhook`,
        authType: 'webhook_hmac',
        ciphertextB64: encW.ciphertextB64,
        ivB64: encW.ivB64,
        authTagB64: encW.authTagB64,
        keyVersion: encW.keyVersion,
        maskedPreview: encW.maskedPreview,
        createdByUserId: input.userId ?? null,
      });
      webhookSecretCredentialId = savedW.credentialId;
    }

    const syncIntervalSeconds = Math.max(0, Math.trunc(input.syncIntervalSeconds ?? 3600));
    // Never mark a new connector 'connected' until connection verification succeeds!
    const created = await this.store.createConnector({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      provider: manifest.provider,
      category: manifest.category,
      displayName: input.displayName,
      connectorVersion: manifest.version,
      authType,
      status: 'configured',
      credentialId,
      webhookSecretCredentialId,
      config,
      destinationSpaceIds: input.destinationSpaceIds ?? [],
      selectedResourceIds: input.selectedResourceIds ?? [],
      syncMode: input.syncMode ?? 'incremental',
      syncIntervalSeconds,
      nextSyncAt: null,
      deletionPolicy: input.deletionPolicy ?? 'remove_from_spaces',
      permissionPolicy: input.permissionPolicy ?? 'admin_only_if_unknown',
      createdByUserId: input.userId ?? null,
    });

    await this.store.logAudit({
      tenantId: input.tenantId,
      connectorId: created.connectorId,
      action: 'connector.created',
      actorType: 'user',
      actorId: input.userId ?? 'unknown',
      outcome: 'success',
      metadata: {provider: manifest.provider, authType, hasCredential: Boolean(credentialId)},
      ipAddress: input.ipAddress,
    });

    return created;
  }

  async listConnectors(tenantId: string, options?: {projectId?: string | null; provider?: string}): Promise<ConnectorRecord[]> {
    return this.store.listConnectors(tenantId, options);
  }

  async getConnector(tenantId: string, connectorId: string): Promise<ConnectorRecord | null> {
    return this.store.getConnectorById(tenantId, connectorId);
  }

  async updateConnector(
    tenantId: string,
    connectorId: string,
    patch: {
      displayName?: string;
      config?: Record<string, unknown>;
      destinationSpaceIds?: string[];
      selectedResourceIds?: string[];
      syncMode?: SyncMode;
      syncIntervalSeconds?: number;
      deletionPolicy?: DeletionPolicy;
      permissionPolicy?: PermissionPolicy;
      webhookSecret?: string | null;
    },
    userId?: string | null,
    ipAddress?: string | null
  ): Promise<ConnectorRecord> {
    const existing = await this.store.getConnectorById(tenantId, connectorId);
    if (!existing) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    this.assertValidPolicies({deletionPolicy: patch.deletionPolicy, permissionPolicy: patch.permissionPolicy});
    const adapter = this.requireAdapter(existing.provider);
    if (patch.config) {
      const val = adapter.validateConfiguration(patch.config, existing.authType);
      if (!val.valid) throw new ConnectorError(val.error || 'Invalid configuration.', 400, 'INVALID_CONFIG');
    }

    let webhookSecretCredentialId: string | undefined;
    if (patch.webhookSecret && patch.webhookSecret.trim()) {
      const encW = this.crypto.encryptSecret({
        tenantId,
        provider: `${existing.provider}:webhook`,
        payload: {webhookSecret: patch.webhookSecret.trim()},
      });
      const savedW = await this.store.saveCredential({
        tenantId,
        provider: `${existing.provider}:webhook`,
        authType: 'webhook_hmac',
        ciphertextB64: encW.ciphertextB64,
        ivB64: encW.ivB64,
        authTagB64: encW.authTagB64,
        keyVersion: encW.keyVersion,
        maskedPreview: encW.maskedPreview,
        createdByUserId: userId ?? null,
      });
      webhookSecretCredentialId = savedW.credentialId;
    }

    const updated = await this.store.updateConnector(tenantId, connectorId, {
      displayName: patch.displayName,
      config: patch.config,
      destinationSpaceIds: patch.destinationSpaceIds,
      selectedResourceIds: patch.selectedResourceIds,
      syncMode: patch.syncMode,
      syncIntervalSeconds: patch.syncIntervalSeconds,
      webhookSecretCredentialId,
      deletionPolicy: patch.deletionPolicy,
      permissionPolicy: patch.permissionPolicy,
    });
    if (!updated) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    await this.store.logAudit({
      tenantId,
      connectorId,
      action: 'connector.updated',
      actorType: 'user',
      actorId: userId ?? 'unknown',
      outcome: 'success',
      metadata: {fields: Object.keys(patch).filter((k) => k !== 'webhookSecret')},
      ipAddress,
    });
    return updated;
  }

  async rotateCredential(input: {
    tenantId: string;
    connectorId: string;
    secret: ConnectorSecretPayload;
    userId?: string | null;
    ipAddress?: string | null;
  }): Promise<ConnectorRecord> {
    const existing = await this.store.getConnectorById(input.tenantId, input.connectorId);
    if (!existing) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const enc = this.crypto.encryptSecret({
      tenantId: input.tenantId,
      provider: existing.provider,
      payload: input.secret,
    });

    if (existing.credentialId) {
      await this.store.rotateCredential({
        tenantId: input.tenantId,
        credentialId: existing.credentialId,
        ciphertextB64: enc.ciphertextB64,
        ivB64: enc.ivB64,
        authTagB64: enc.authTagB64,
        keyVersion: enc.keyVersion,
        maskedPreview: enc.maskedPreview,
        scopes: input.secret.scopes,
        expiresAt: input.secret.expiresAt ?? null,
      });
    } else {
      const saved = await this.store.saveCredential({
        tenantId: input.tenantId,
        provider: existing.provider,
        authType: existing.authType,
        ciphertextB64: enc.ciphertextB64,
        ivB64: enc.ivB64,
        authTagB64: enc.authTagB64,
        keyVersion: enc.keyVersion,
        maskedPreview: enc.maskedPreview,
        scopes: input.secret.scopes,
        expiresAt: input.secret.expiresAt ?? null,
        createdByUserId: input.userId ?? null,
      });
      await this.store.updateConnector(input.tenantId, input.connectorId, {credentialId: saved.credentialId});
    }

    await this.store.logAudit({
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      action: 'connector.credential.rotated',
      actorType: 'user',
      actorId: input.userId ?? 'unknown',
      outcome: 'success',
      metadata: {provider: existing.provider},
      ipAddress: input.ipAddress,
    });

    return (await this.store.getConnectorById(input.tenantId, input.connectorId))!;
  }

  async disconnectConnector(
    tenantId: string,
    connectorId: string,
    userId?: string | null,
    ipAddress?: string | null
  ): Promise<ConnectorRecord> {
    const existing = await this.store.getConnectorById(tenantId, connectorId);
    if (!existing) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const adapter = this.registry.getAdapter(existing.provider);
    if (adapter?.disconnect) {
      try {
        const ctx = await this.buildRuntimeContext(existing);
        await adapter.disconnect(ctx);
      } catch {
        // Always complete revocation locally even if remote call fails.
      }
    }

    if (existing.credentialId) {
      await this.store.revokeCredential(tenantId, existing.credentialId);
    }

    const updated = await this.store.updateConnector(tenantId, connectorId, {
      status: 'disconnected',
      nextSyncAt: null,
      lastTestStatus: null,
      lastTestError: null,
    });

    await this.store.logAudit({
      tenantId,
      connectorId,
      action: 'connector.disconnected',
      actorType: 'user',
      actorId: userId ?? 'unknown',
      outcome: 'success',
      metadata: {credentialRevoked: Boolean(existing.credentialId)},
      ipAddress,
    });
    return updated!;
  }

  async deleteConnector(
    tenantId: string,
    connectorId: string,
    userId?: string | null,
    ipAddress?: string | null
  ): Promise<boolean> {
    const existing = await this.store.getConnectorById(tenantId, connectorId);
    if (!existing) return false;
    if (existing.credentialId) {
      await this.store.revokeCredential(tenantId, existing.credentialId);
    }
    const deleted = await this.store.deleteConnector(tenantId, connectorId);
    await this.store.logAudit({
      tenantId,
      connectorId,
      action: 'connector.deleted',
      actorType: 'user',
      actorId: userId ?? 'unknown',
      outcome: deleted ? 'success' : 'failure',
      metadata: {provider: existing.provider},
      ipAddress,
    });
    return deleted;
  }

  // ── Internal Runtime Context & Token Refresh ───────────────────────────────

  private async resolveSecret(connector: ConnectorRecord): Promise<ConnectorSecretPayload> {
    if (!connector.credentialId) return {};
    const row = await this.store.getCredentialSecretRow(connector.tenantId, connector.credentialId);
    if (!row) return {};
    const secret = this.crypto.decryptSecret({
      tenantId: connector.tenantId,
      provider: connector.provider,
      ciphertextB64: row.ciphertextB64,
      ivB64: row.ivB64,
      authTagB64: row.authTagB64,
    });

    // Proactive OAuth token refresh if near expiry and refreshToken available.
    const adapter = this.registry.getAdapter(connector.provider);
    if (
      adapter?.refreshOAuthToken &&
      secret.refreshToken &&
      secret.expiresAt &&
      Date.parse(secret.expiresAt) - Date.now() < 60_000
    ) {
      try {
        const refreshed = await adapter.refreshOAuthToken({
          refreshToken: secret.refreshToken,
          config: connector.config,
          clientId: secret.clientId,
          clientSecret: secret.clientSecret,
        });
        const merged: ConnectorSecretPayload = {
          ...secret,
          ...refreshed,
          refreshToken: refreshed.refreshToken ?? secret.refreshToken,
        };
        const enc = this.crypto.encryptSecret({
          tenantId: connector.tenantId,
          provider: connector.provider,
          payload: merged,
        });
        await this.store.rotateCredential({
          tenantId: connector.tenantId,
          credentialId: connector.credentialId,
          ciphertextB64: enc.ciphertextB64,
          ivB64: enc.ivB64,
          authTagB64: enc.authTagB64,
          keyVersion: enc.keyVersion,
          maskedPreview: enc.maskedPreview,
          scopes: merged.scopes,
          expiresAt: merged.expiresAt ?? null,
        });
        return merged;
      } catch {
        return secret;
      }
    }
    return secret;
  }

  private async buildRuntimeContext(
    connector: ConnectorRecord,
    overrides?: {signal?: AbortSignal; maxResourcesPerSync?: number}
  ): Promise<ConnectorRuntimeContext> {
    const secret = await this.resolveSecret(connector);
    const checkpoint = await this.store.getCheckpoint(connector.tenantId, connector.connectorId, 'default');
    return {
      connectorId: connector.connectorId,
      tenantId: connector.tenantId,
      projectId: connector.projectId,
      config: connector.config,
      secret,
      checkpoint,
      selectedResourceIds: connector.selectedResourceIds,
      signal: overrides?.signal,
      maxResourcesPerSync: overrides?.maxResourcesPerSync ?? 100,
    };
  }

  // ── OAuth 2.0 CSPRNG State Flow ────────────────────────────────────────────

  async startOAuthFlow(input: {
    tenantId: string;
    userId: string;
    connectorId: string;
    redirectUri: string;
    clientId: string;
    scopes?: string[];
  }): Promise<{authorizationUrl: string; state: string; expiresAt: string}> {
    const connector = await this.store.getConnectorById(input.tenantId, input.connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const adapter = this.requireAdapter(connector.provider);
    const manifest = adapter.getManifest();
    if (!manifest.oauthAuthorizeUrl) {
      throw new ConnectorError(`Provider "${manifest.provider}" does not support OAuth 2.0.`, 400, 'OAUTH_UNSUPPORTED');
    }

    const validatedRedirect = validateOAuthRedirectUri(input.redirectUri);
    const rawState = base64Url(crypto.randomBytes(32));
    const stateHash = sha256Hex(rawState);
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const encVerifier = this.crypto.encryptString(`${input.tenantId}|oauth_pkce|${input.connectorId}`, codeVerifier);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    await this.store.createOAuthState({
      stateHash,
      tenantId: input.tenantId,
      userId: input.userId,
      connectorId: input.connectorId,
      provider: manifest.provider,
      redirectUri: validatedRedirect,
      codeVerifierCiphertextB64: encVerifier.ciphertextB64,
      codeVerifierIvB64: encVerifier.ivB64,
      codeVerifierTagB64: encVerifier.authTagB64,
      expiresAt,
    });

    const authUrl = new URL(manifest.oauthAuthorizeUrl);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', input.clientId);
    authUrl.searchParams.set('redirect_uri', validatedRedirect);
    authUrl.searchParams.set('state', rawState);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    const scopes = input.scopes && input.scopes.length > 0 ? input.scopes : manifest.oauthScopes ?? [];
    if (scopes.length > 0) authUrl.searchParams.set('scope', scopes.join(' '));
    if (manifest.provider === 'google_drive') {
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
    }

    await this.store.logAudit({
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      action: 'connector.oauth.started',
      actorType: 'user',
      actorId: input.userId,
      outcome: 'success',
      metadata: {provider: manifest.provider},
    });

    return {authorizationUrl: authUrl.toString(), state: rawState, expiresAt};
  }

  async handleOAuthCallback(input: {
    state: string;
    code: string;
    expectedTenantId?: string;
  }): Promise<{connector: ConnectorRecord}> {
    if (!input.state || !input.code) {
      throw new ConnectorError('OAuth state and authorization code are required.', 400, 'INVALID_OAUTH_CALLBACK');
    }
    const stateHash = sha256Hex(input.state);
    const stateRow = await this.store.consumeOAuthState(stateHash);
    if (!stateRow) {
      throw new ConnectorError('OAuth state is invalid, expired, or already used.', 400, 'INVALID_OAUTH_STATE');
    }
    if (input.expectedTenantId && stateRow.tenantId !== input.expectedTenantId) {
      throw new ConnectorError('OAuth state does not belong to the active tenant.', 403, 'TENANT_ISOLATION_VIOLATION');
    }

    const connector = await this.store.getConnectorById(stateRow.tenantId, stateRow.connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const adapter = this.requireAdapter(connector.provider);
    if (!adapter.exchangeOAuthCode) {
      throw new ConnectorError('Provider does not implement OAuth token exchange.', 400, 'OAUTH_UNSUPPORTED');
    }

    const existingSecret = await this.resolveSecret(connector);
    if (!existingSecret.clientId || !existingSecret.clientSecret) {
      throw new ConnectorError('OAuth clientId and clientSecret must be configured on the connector.', 400, 'MISSING_OAUTH_CLIENT');
    }

    let codeVerifier: string | null = null;
    if (
      stateRow.codeVerifierCiphertextB64 &&
      stateRow.codeVerifierIvB64 &&
      stateRow.codeVerifierTagB64
    ) {
      codeVerifier = this.crypto.decryptString(
        `${stateRow.tenantId}|oauth_pkce|${stateRow.connectorId}`,
        stateRow.codeVerifierCiphertextB64,
        stateRow.codeVerifierIvB64,
        stateRow.codeVerifierTagB64
      );
    }

    const exchanged = await adapter.exchangeOAuthCode({
      code: input.code,
      redirectUri: stateRow.redirectUri,
      config: connector.config,
      clientId: existingSecret.clientId,
      clientSecret: existingSecret.clientSecret,
      codeVerifier,
    });

    const updated = await this.rotateCredential({
      tenantId: stateRow.tenantId,
      connectorId: stateRow.connectorId,
      secret: {
        ...existingSecret,
        ...exchanged,
        refreshToken: exchanged.refreshToken ?? existingSecret.refreshToken,
      },
      userId: stateRow.userId,
    });

    const nextSyncAt = updated.syncIntervalSeconds > 0
      ? new Date(Date.now() + updated.syncIntervalSeconds * 1000).toISOString()
      : null;

    const connected = (await this.store.updateConnector(stateRow.tenantId, stateRow.connectorId, {
      status: 'connected',
      nextSyncAt,
      lastTestedAt: new Date().toISOString(),
      lastTestStatus: 'ok',
      lastTestError: null,
    }))!;

    await this.store.logAudit({
      tenantId: stateRow.tenantId,
      connectorId: stateRow.connectorId,
      action: 'connector.oauth.completed',
      actorType: 'user',
      actorId: stateRow.userId,
      outcome: 'success',
      metadata: {provider: connector.provider},
    });

    return {connector: connected};
  }

  // ── Test & Discover ────────────────────────────────────────────────────────

  async testConnection(tenantId: string, connectorId: string, userId?: string | null) {
    const connector = await this.store.getConnectorById(tenantId, connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const adapter = this.requireAdapter(connector.provider);
    const ctx = await this.buildRuntimeContext(connector);
    const now = new Date().toISOString();

    let result: {ok: boolean; latencyMs: number; details?: Record<string, unknown>; error?: string};
    try {
      result = await adapter.testConnection(ctx);
    } catch (err) {
      const safeErr = redactSecretValues(err instanceof Error ? err.message : 'Connection failed.', ctx.secret);
      result = {ok: false, latencyMs: 0, error: safeErr};
    }

    const nextSyncAt = result.ok && connector.syncIntervalSeconds > 0
      ? new Date(Date.now() + connector.syncIntervalSeconds * 1000).toISOString()
      : null;

    await this.store.updateConnector(tenantId, connectorId, {
      status: result.ok ? 'connected' : 'failed',
      nextSyncAt: result.ok ? nextSyncAt : connector.nextSyncAt,
      lastTestedAt: now,
      lastTestStatus: result.ok ? 'ok' : 'error',
      lastTestError: result.ok ? null : (result.error ?? 'Connection test failed.'),
    });

    await this.store.logAudit({
      tenantId,
      connectorId,
      action: 'connector.test',
      actorType: userId ? 'user' : 'system',
      actorId: userId ?? 'system',
      outcome: result.ok ? 'success' : 'failure',
      metadata: {latencyMs: result.latencyMs, error: result.error ?? null},
    });

    return result;
  }

  async discoverResources(
    tenantId: string,
    connectorId: string,
    options?: {limit?: number; cursor?: string | null}
  ): Promise<{resources: DiscoveredResource[]; nextCursor: string | null}> {
    const connector = await this.store.getConnectorById(tenantId, connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');
    const adapter = this.requireAdapter(connector.provider);
    const ctx = await this.buildRuntimeContext(connector);
    return adapter.discoverResources(ctx, options);
  }

  // ── Durable Sync Execution ─────────────────────────────────────────────────

  async runSync(input: {
    tenantId: string;
    connectorId: string;
    triggerType?: 'manual' | 'scheduled' | 'webhook';
    syncMode?: SyncMode;
    existingJobId?: string;
    actorId?: string | null;
    maxAttempts?: number;
    maxResourcesPerSync?: number;
  }): Promise<SyncJobRecord> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const connector = await this.store.getConnectorById(input.tenantId, input.connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');
    if (connector.status === 'disconnected') {
      throw new ConnectorError('Cannot sync a disconnected connector.', 400, 'CONNECTOR_DISCONNECTED');
    }

    return runWithCorrelation(
      {
        correlationId: newCorrelationId(),
        tenantId: connector.tenantId,
        projectId: connector.projectId,
      },
      async () => {

    const adapter = this.requireAdapter(connector.provider);
    const syncMode = input.syncMode ?? connector.syncMode;

    let job = input.existingJobId
      ? await this.store.getSyncJob(input.tenantId, input.existingJobId)
      : null;
    if (!job) {
      job = await this.store.createSyncJob({
        tenantId: connector.tenantId,
        projectId: connector.projectId,
        connectorId: connector.connectorId,
        triggerType: input.triggerType ?? 'manual',
        syncMode,
        maxAttempts: input.maxAttempts ?? 3,
      });
    }

    const attempt = job.attemptCount + 1;
    const abortController = new AbortController();
    this.activeAbortControllers.set(job.jobId, abortController);

    await this.store.updateSyncJob(connector.tenantId, job.jobId, {
      status: 'running',
      attemptCount: attempt,
      startedAt: job.startedAt ?? new Date().toISOString(),
      nextRetryAt: null,
    });
    await this.store.updateConnector(connector.tenantId, connector.connectorId, {
      status: 'synchronizing',
    });

    let ctx: ConnectorRuntimeContext | null = null;
    let discoveredCount = 0;
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;
    const itemErrors: string[] = [];

    try {
      ctx = await this.buildRuntimeContext(connector, {
        signal: abortController.signal,
        maxResourcesPerSync: input.maxResourcesPerSync ?? 100,
      });

      const selectedSet = connector.selectedResourceIds.length > 0
        ? new Set(connector.selectedResourceIds)
        : null;

      let changes: Array<{type: 'upsert' | 'delete'; externalResourceId: string; resource?: DiscoveredResource}>;
      let nextCheckpoint: Omit<import('./types.ts').ConnectorCheckpoint, 'updatedAt'> | null = null;

      if (syncMode === 'incremental') {
        const ch = await adapter.fetchResourceChanges(ctx, ctx.checkpoint);
        changes = ch.changes;
        nextCheckpoint = ch.nextCheckpoint;
      } else {
        const listed = await adapter.listResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
        changes = listed.resources.map((r) => ({
          type: 'upsert',
          externalResourceId: r.externalResourceId,
          resource: r,
        }));
      }

      if (selectedSet) {
        changes = changes.filter((c) => selectedSet.has(c.externalResourceId));
      }

      discoveredCount = changes.length;
      const manifest = adapter.getManifest();

      for (const change of changes) {
        // Check durable cancellation flag before each resource
        const latestJob = await this.store.getSyncJob(connector.tenantId, job.jobId);
        if (latestJob?.cancelRequested || abortController.signal.aborted) {
          const cancelled = (await this.store.updateSyncJob(connector.tenantId, job.jobId, {
            status: 'cancelled',
            discoveredCount,
            importedCount,
            updatedCount,
            skippedCount,
            deletedCount,
            failedCount,
            errorSummary: 'Sync cancelled by user.',
            completedAt: new Date().toISOString(),
          }))!;
          await this.store.updateConnector(connector.tenantId, connector.connectorId, {
            status: 'connected',
            lastSyncAt: new Date().toISOString(),
            lastSyncStatus: 'cancelled',
          });
          return cancelled;
        }

        try {
          if (change.type === 'delete') {
            await this.pipeline.handleSourceDeletion({
              connector,
              externalResourceId: change.externalResourceId,
              actorId: input.actorId,
            });
            deletedCount += 1;
            continue;
          }

          // Fast ETag/modified skip before downloading body
          const existingRes = await this.store.getResourceByExternalId(
            connector.tenantId,
            connector.connectorId,
            change.externalResourceId
          );
          if (
            syncMode === 'incremental' &&
            existingRes &&
            existingRes.syncStatus === 'active' &&
            existingRes.etag &&
            change.resource?.etag &&
            existingRes.etag === change.resource.etag
          ) {
            skippedCount += 1;
            continue;
          }

          const fetched = await adapter.fetchResource(ctx, change.externalResourceId, change.resource);
          let perms: {supported: boolean; entries: import('./types.ts').SourcePermissionEntry[]} | undefined;
          if (manifest.supportsPermissionsSync) {
            perms = await adapter.getPermissions(ctx, change.externalResourceId);
          } else {
            perms = {supported: false, entries: []};
          }

          const outcome = await this.pipeline.ingestResource({
            connector,
            resource: fetched,
            actorId: input.actorId,
            permissions: perms,
          });
          if (outcome.action === 'imported') importedCount += 1;
          else if (outcome.action === 'updated') updatedCount += 1;
          else skippedCount += 1;
        } catch (itemErr) {
          failedCount += 1;
          const safeMsg = redactSecretValues(itemErr instanceof Error ? itemErr.message : 'Item sync failed.', ctx.secret);
          if (itemErrors.length < 10) {
            itemErrors.push(`${change.externalResourceId}: ${safeMsg}`);
          }
        }
      }

      if (nextCheckpoint && failedCount === 0) {
        await this.store.saveCheckpoint(connector.tenantId, connector.connectorId, nextCheckpoint);
      }

      const finalStatus = failedCount > 0 ? 'partial' : 'completed';
      const now = new Date().toISOString();
      const nextSyncAt = connector.syncIntervalSeconds > 0
        ? new Date(Date.now() + connector.syncIntervalSeconds * 1000).toISOString()
        : null;

      const updatedJob = (await this.store.updateSyncJob(connector.tenantId, job.jobId, {
        status: finalStatus,
        discoveredCount,
        importedCount,
        updatedCount,
        skippedCount,
        deletedCount,
        failedCount,
        errorSummary: itemErrors.length > 0 ? itemErrors.join(' | ') : null,
        details: {itemErrors},
        completedAt: now,
      }))!;

      await this.store.updateConnector(connector.tenantId, connector.connectorId, {
        status: 'connected',
        lastSyncAt: now,
        lastSyncStatus: finalStatus,
        lastSyncError: itemErrors.length > 0 ? itemErrors[0] : null,
        nextSyncAt,
      });

      await this.store.logAudit({
        tenantId: connector.tenantId,
        connectorId: connector.connectorId,
        action: 'connector.sync.finished',
        actorType: input.triggerType === 'webhook' ? 'webhook' : input.triggerType === 'scheduled' ? 'scheduler' : 'user',
        actorId: input.actorId ?? input.triggerType ?? 'manual',
        outcome: failedCount === 0 ? 'success' : 'failure',
        metadata: {jobId: job.jobId, status: finalStatus, importedCount, updatedCount, skippedCount, deletedCount, failedCount},
      });

      void emitObservedTrace({
        tenantId: connector.tenantId,
        projectId: connector.projectId,
        actorType: input.triggerType === 'webhook' ? 'webhook' : input.triggerType === 'scheduled' ? 'scheduler' : 'user',
        actorId: input.actorId ?? input.triggerType ?? 'manual',
        operationType: 'connector_sync',
        status: failedCount > 0 && importedCount === 0 && updatedCount === 0 ? 'error' : 'ok',
        errorCategory: failedCount > 0 ? 'connector_error' : 'none',
        errorMessage: itemErrors.length > 0 ? itemErrors[0] : null,
        provider: connector.provider,
        connectorId: connector.connectorId,
        spaceId: connector.destinationSpaceIds[0] ?? null,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: now,
        metadata: {
          jobId: job.jobId,
          status: finalStatus,
          discoveredCount,
          importedCount,
          updatedCount,
          skippedCount,
          deletedCount,
          failedCount,
        },
      });

      if (importedCount + updatedCount + deletedCount > 0) {
        void notifyMonitoringEvent({
          tenantId: connector.tenantId,
          eventType: 'on_source_update',
          resourceId: connector.connectorId,
        });
      }

      return updatedJob;
    } catch (err) {
      const safeMsg = redactSecretValues(err instanceof Error ? err.message : 'Sync failed.', ctx?.secret);
      const isRetryable = err instanceof ConnectorError ? err.retryable : false;
      const retryAfterMs = err instanceof ConnectorError ? err.retryAfterMs : undefined;
      const exhausted = attempt >= job.maxAttempts || !isRetryable;

      const now = new Date().toISOString();
      const status = exhausted ? 'dead_letter' : 'failed';
      const nextRetryAt = !exhausted
        ? new Date(Date.now() + (retryAfterMs ?? computeBackoffMs(attempt))).toISOString()
        : null;

      const updatedJob = (await this.store.updateSyncJob(connector.tenantId, job.jobId, {
        status,
        discoveredCount,
        importedCount,
        updatedCount,
        skippedCount,
        deletedCount,
        failedCount: Math.max(1, failedCount),
        errorSummary: safeMsg,
        deadLetterReason: exhausted ? (isRetryable ? 'max_attempts_exhausted' : 'non_retryable_error') : null,
        nextRetryAt,
        completedAt: exhausted ? now : null,
      }))!;

      await this.store.updateConnector(connector.tenantId, connector.connectorId, {
        status: 'failed',
        lastSyncAt: now,
        lastSyncStatus: status,
        lastSyncError: safeMsg,
      });

      await this.store.logAudit({
        tenantId: connector.tenantId,
        connectorId: connector.connectorId,
        action: exhausted ? 'connector.sync.dead_letter' : 'connector.sync.failed',
        actorType: 'system',
        actorId: input.actorId ?? 'sync',
        outcome: 'failure',
        metadata: {jobId: job.jobId, attempt, retryable: isRetryable, error: safeMsg},
      });

      void emitObservedTrace({
        tenantId: connector.tenantId,
        projectId: connector.projectId,
        actorType: 'system',
        actorId: input.actorId ?? 'sync',
        operationType: 'connector_sync',
        status: 'error',
        errorCategory: 'connector_error',
        errorMessage: safeMsg,
        provider: connector.provider,
        connectorId: connector.connectorId,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: now,
        metadata: {
          jobId: job.jobId,
          status,
          attempt,
          retryable: isRetryable,
        },
      });

      return updatedJob;
    } finally {
      this.activeAbortControllers.delete(job.jobId);
    }
      }
    );
  }

  async cancelSyncJob(tenantId: string, connectorId: string, jobId: string): Promise<boolean> {
    const ok = await this.store.requestCancelSyncJob(tenantId, connectorId, jobId);
    const controller = this.activeAbortControllers.get(jobId);
    if (controller) controller.abort();
    return ok;
  }

  // ── Replay-Protected Signed Webhooks ───────────────────────────────────────

  async handleWebhook(input: {
    connectorId: string;
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    ipAddress?: string | null;
  }): Promise<{accepted: boolean; duplicate: boolean; eventType: string; jobId?: string}> {
    const connector = await this.store.getConnectorByIdInternal(input.connectorId);
    if (!connector) throw new ConnectorError('Connector not found.', 404, 'CONNECTOR_NOT_FOUND');

    const adapter = this.requireAdapter(connector.provider);
    if (!adapter.verifyWebhookSignature) {
      throw new ConnectorError(`Provider "${connector.provider}" does not support signed webhooks.`, 400, 'WEBHOOK_UNSUPPORTED');
    }
    if (!connector.webhookSecretCredentialId) {
      throw new ConnectorError('Webhook secret is not configured for this connector.', 401, 'WEBHOOK_SECRET_MISSING');
    }

    const secretRow = await this.store.getCredentialSecretRow(connector.tenantId, connector.webhookSecretCredentialId);
    if (!secretRow) {
      throw new ConnectorError('Webhook secret is revoked or missing.', 401, 'WEBHOOK_SECRET_MISSING');
    }
    const secretPayload = this.crypto.decryptSecret({
      tenantId: connector.tenantId,
      provider: `${connector.provider}:webhook`,
      ciphertextB64: secretRow.ciphertextB64,
      ivB64: secretRow.ivB64,
      authTagB64: secretRow.authTagB64,
    });
    const webhookSecret = secretPayload.webhookSecret ?? '';

    const verification = adapter.verifyWebhookSignature({
      headers: input.headers,
      rawBody: input.rawBody,
      webhookSecret,
    });

    const payloadSha256 = crypto.createHash('sha256').update(input.rawBody).digest('hex');

    if (!verification.valid) {
      await this.store.logAudit({
        tenantId: connector.tenantId,
        connectorId: connector.connectorId,
        action: 'connector.webhook.rejected',
        actorType: 'webhook',
        actorId: connector.provider,
        outcome: 'denied',
        metadata: {reason: verification.error ?? 'invalid_signature'},
        ipAddress: input.ipAddress,
      });
      throw new ConnectorError(verification.error ?? 'Invalid webhook signature.', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const rec = await this.store.recordWebhookEvent({
      tenantId: connector.tenantId,
      connectorId: connector.connectorId,
      deliveryId: verification.deliveryId,
      provider: connector.provider,
      eventType: verification.eventType,
      signatureValid: true,
      payloadSha256,
      status: 'received',
    });

    if (!rec.inserted) {
      return {accepted: true, duplicate: true, eventType: verification.eventType};
    }

    // Queue durable incremental sync triggered by webhook
    const job = await this.store.createSyncJob({
      tenantId: connector.tenantId,
      projectId: connector.projectId,
      connectorId: connector.connectorId,
      triggerType: 'webhook',
      syncMode: 'incremental',
      details: {webhookEventId: rec.eventId, eventType: verification.eventType, deliveryId: verification.deliveryId},
    });
    await this.store.markWebhookEventStatus(connector.tenantId, rec.eventId, 'processed');

    return {accepted: true, duplicate: false, eventType: verification.eventType, jobId: job.jobId};
  }

  // ── Inspection ─────────────────────────────────────────────────────────────

  listResources(tenantId: string, connectorId: string, options?: {status?: string; limit?: number}): Promise<ConnectorResourceRecord[]> {
    return this.store.listResources(tenantId, connectorId, options);
  }

  listSyncHistory(tenantId: string, connectorId: string, limit = 50): Promise<SyncJobRecord[]> {
    return this.store.listSyncJobs(tenantId, connectorId, limit);
  }

  listDeadLetter(tenantId: string, connectorId?: string, limit = 50): Promise<SyncJobRecord[]> {
    return this.store.listDeadLetterJobs(tenantId, connectorId, limit);
  }

  listPermissions(tenantId: string, connectorId: string, externalResourceId?: string): Promise<ConnectorPermissionRecord[]> {
    return this.store.listConnectorPermissions(tenantId, connectorId, externalResourceId);
  }
}
