/**
 * OriginZero Model Intelligence — Phase 5 BYOM Gateway & Model Registry Service.
 *
 * Orchestrates:
 *  - Provider catalog & adapter dispatch (OpenAI, Anthropic, Gemini, OpenAI-compatible, Ollama)
 *  - AES-256-GCM encrypted credential lifecycle (create, rotate, revoke — never plaintext)
 *  - Model CRUD, default selection, enable/disable, connectivity testing
 *  - Concurrency-bounded `complete()` & `stream()` with cost calculation ONLY from
 *    customer-configured pricing and provider-reported token counts
 */
import {CredentialVault, sanitizeSecretFromMessage} from './credentialVault.ts';
import {validateModelEndpointUrl, type EndpointGuardOptions} from './endpointGuard.ts';
import {ModelsStore} from './modelsStore.ts';
import {createProviderRegistry, PROVIDER_CATALOG, validateCustomHttpConfig} from './providers.ts';
import {emitObservedTrace, notifyMonitoringEvent} from '../observability/telemetryHook.ts';
import {
  ModelGatewayError,
  type ChatMessage,
  type CredentialMetadataRecord,
  type CustomHttpConfig,
  type ModelCapabilities,
  type ModelCompletionResponse,
  type ModelConfigRecord,
  type ModelLimits,
  type ModelPricing,
  type ModelProvider,
  type ModelStreamChunk,
  type ProviderDescriptor,
  type ProviderId,
  type TokenUsage,
} from './types.ts';

const VALID_PROVIDERS = new Set<ProviderId>([
  'openai',
  'anthropic',
  'gemini',
  'openai_compatible',
  'ollama',
  'litellm',
  'llamafactory',
  'local_lora',
  'custom_http',
]);

export function isLiteLlmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LITELLM_ENABLED?.trim().toLowerCase() === 'true';
}

export function isLlamaFactoryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LLAMAFACTORY_ENABLED?.trim().toLowerCase() === 'true';
}

export function isLocalLoraEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.ORIGINZERO_LOCAL_FINETUNING_ENABLED?.trim().toLowerCase() === 'true' &&
    env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() === 'true'
  );
}

function calculateEstimatedCostUsd(usage: TokenUsage, pricing: ModelPricing): number | null {
  if (pricing.source !== 'customer_configured') return null;
  if (usage.inputTokens === null && usage.outputTokens === null) return null;
  let total = 0;
  let computed = false;
  if (usage.inputTokens !== null && pricing.inputCostPer1MTokensUsd !== null) {
    total += (usage.inputTokens / 1_000_000) * pricing.inputCostPer1MTokensUsd;
    computed = true;
  }
  if (usage.outputTokens !== null && pricing.outputCostPer1MTokensUsd !== null) {
    total += (usage.outputTokens / 1_000_000) * pricing.outputCostPer1MTokensUsd;
    computed = true;
  }
  return computed ? Number(total.toFixed(6)) : null;
}

export class ModelsService {
  readonly store: ModelsStore;
  readonly vault: CredentialVault;
  readonly guardOptions: EndpointGuardOptions;
  private readonly providers: Map<ProviderId, ModelProvider>;
  private readonly inFlightByTenant = new Map<string, number>();
  private readonly maxConcurrencyPerTenant: number;

  constructor(
    options: {
      store?: ModelsStore;
      vault?: CredentialVault;
      guardOptions?: EndpointGuardOptions;
      maxConcurrencyPerTenant?: number;
    } = {}
  ) {
    this.store = options.store ?? new ModelsStore();
    this.vault = options.vault ?? new CredentialVault();
    this.guardOptions = options.guardOptions ?? {};
    this.providers = createProviderRegistry(options.guardOptions);
    const envMax = Number(process.env.ORIGINZERO_WORKSPACE_MAX_CONCURRENCY ?? 8);
    this.maxConcurrencyPerTenant = Math.max(
      1,
      Math.trunc(options.maxConcurrencyPerTenant ?? (Number.isFinite(envMax) && envMax > 0 ? envMax : 8))
    );
  }

  getProviderCatalog(): {
    encryptionConfigured: boolean;
    localEndpointsAllowed: boolean;
    litellmEnabled: boolean;
    llamafactoryEnabled: boolean;
    localLoraEnabled: boolean;
    providers: ProviderDescriptor[];
  } {
    return {
      encryptionConfigured: this.vault.isConfigured(),
      localEndpointsAllowed: process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS === 'true',
      litellmEnabled: isLiteLlmEnabled(),
      llamafactoryEnabled: isLlamaFactoryEnabled(),
      localLoraEnabled: isLocalLoraEnabled(),
      providers: PROVIDER_CATALOG,
    };
  }

  private assertProviderEnabled(provider: ProviderId): void {
    if (provider === 'litellm' && !isLiteLlmEnabled()) {
      throw new ModelGatewayError(
        'LiteLLM proxy provider is disabled. Set LITELLM_ENABLED=true and LITELLM_PROXY_URL to enable.',
        503,
        'LITELLM_DISABLED'
      );
    }
    if (provider === 'llamafactory' && !isLlamaFactoryEnabled()) {
      throw new ModelGatewayError(
        'LLaMA-Factory local adapter provider is disabled. Set LLAMAFACTORY_ENABLED=true and LLAMAFACTORY_API_URL to enable.',
        503,
        'LLAMAFACTORY_DISABLED'
      );
    }
    if (provider === 'local_lora' && !isLocalLoraEnabled()) {
      throw new ModelGatewayError(
        'Local LoRA sidecar is disabled. Set ORIGINZERO_LOCAL_FINETUNING_ENABLED=true and PYTHON_SERVICE_ENABLED=true to enable.',
        503,
        'LOCAL_LORA_DISABLED'
      );
    }
  }

  private assertProvider(provider: string): ProviderId {
    if (!VALID_PROVIDERS.has(provider as ProviderId)) {
      throw new ModelGatewayError(
        `Unsupported provider "${provider}". Supported: openai, anthropic, gemini, openai_compatible, ollama, litellm, llamafactory, local_lora, custom_http.`,
        400,
        'UNSUPPORTED_PROVIDER'
      );
    }
    return provider as ProviderId;
  }

  private getAdapter(provider: ProviderId): ModelProvider {
    const adapter = this.providers.get(provider);
    if (!adapter) {
      throw new ModelGatewayError(
        `Provider adapter for "${provider}" is not registered.`,
        400,
        'UNSUPPORTED_PROVIDER'
      );
    }
    return adapter;
  }

  private acquireSlot(tenantId: string): void {
    const current = this.inFlightByTenant.get(tenantId) ?? 0;
    if (current >= this.maxConcurrencyPerTenant) {
      throw new ModelGatewayError(
        'Too many concurrent model requests for this workspace. Please retry shortly.',
        429,
        'CONCURRENCY_LIMIT_EXCEEDED'
      );
    }
    this.inFlightByTenant.set(tenantId, current + 1);
  }

  private releaseSlot(tenantId: string): void {
    const current = this.inFlightByTenant.get(tenantId) ?? 0;
    if (current <= 1) {
      this.inFlightByTenant.delete(tenantId);
    } else {
      this.inFlightByTenant.set(tenantId, current - 1);
    }
  }

  async createModel(input: {
    tenantId: string;
    projectId?: string | null;
    provider: string;
    modelName: string;
    displayName?: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    credentialLabel?: string;
    isDefault?: boolean;
    isEnabled?: boolean;
    capabilities?: Partial<ModelCapabilities>;
    pricing?: Partial<ModelPricing>;
    limits?: Partial<ModelLimits>;
    customHttp?: CustomHttpConfig | null;
    actorType?: 'user' | 'api_key' | 'system';
    actorId?: string;
    ipAddress?: string | null;
  }): Promise<ModelConfigRecord> {
    const provider = this.assertProvider(input.provider);
    this.assertProviderEnabled(provider);
    const descriptor = PROVIDER_CATALOG.find((p) => p.id === provider)!;
    const modelName = String(input.modelName ?? '').trim();
    if (!modelName) {
      throw new ModelGatewayError('Model name is required.', 400, 'INVALID_MODEL_NAME');
    }

    const envDefaultEndpoint =
      provider === 'litellm'
        ? process.env.LITELLM_PROXY_URL?.trim() || null
        : provider === 'llamafactory'
          ? process.env.LLAMAFACTORY_API_URL?.trim() || null
          : null;
    const endpointUrl =
      input.endpointUrl?.trim() || envDefaultEndpoint || descriptor.defaultEndpointUrl || null;
    if (descriptor.requiresEndpointUrl && !endpointUrl) {
      throw new ModelGatewayError(
        `Provider ${descriptor.displayName} requires an endpointUrl.`,
        400,
        'MISSING_ENDPOINT_URL'
      );
    }

    let normalizedCustomHttp: CustomHttpConfig | null = null;
    if (provider === 'custom_http') {
      const validation = validateCustomHttpConfig(input.customHttp);
      if (!validation.valid) {
        throw new ModelGatewayError(
          validation.error || 'Invalid custom HTTP configuration.',
          400,
          'INVALID_CUSTOM_HTTP_CONFIG'
        );
      }
      const checked = await validateModelEndpointUrl('custom_http', endpointUrl!, this.guardOptions);
      if (checked.dispatcher && typeof (checked.dispatcher as any).close === 'function') {
        void (checked.dispatcher as any).close().catch(() => {});
      }
      normalizedCustomHttp = {
        requestTemplate: input.customHttp!.requestTemplate.trim(),
        responsePath: input.customHttp!.responsePath.trim(),
        headers: input.customHttp!.headers,
        ...(input.customHttp!.authType ? {authType: input.customHttp!.authType} : {}),
        ...(input.customHttp!.authHeaderName?.trim()
          ? {authHeaderName: input.customHttp!.authHeaderName.trim()}
          : {}),
        method: 'POST',
      };
    }

    const rawApiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    if (descriptor.requiresApiKey && !rawApiKey) {
      throw new ModelGatewayError(
        `Provider ${descriptor.displayName} requires an API key.`,
        400,
        'MISSING_API_KEY'
      );
    }

    let credentialId: string | null = null;
    if (rawApiKey) {
      // Fail-closed: throws 503 ENCRYPTION_KEY_MISSING if master key is unset
      const encrypted = this.vault.encrypt({
        tenantId: input.tenantId,
        provider,
        plaintextSecret: rawApiKey,
      });
      const cred = await this.store.createCredential({
        tenantId: input.tenantId,
        label: input.credentialLabel?.trim() || `${input.displayName || modelName} key`,
        provider,
        ciphertextB64: encrypted.ciphertextB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
        keyVersion: encrypted.keyVersion,
        maskedPreview: encrypted.maskedPreview,
        createdByUserId: input.actorId ?? null,
      });
      credentialId = cred.credentialId;
    }

    const created = await this.store.createModelConfig({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      provider,
      modelName,
      displayName: input.displayName?.trim() || modelName,
      endpointUrl,
      credentialId,
      isDefault: input.isDefault,
      isEnabled: input.isEnabled,
      capabilities: input.capabilities,
      pricing: input.pricing,
      limits: input.limits,
      customHttp: normalizedCustomHttp,
      createdByUserId: input.actorId ?? null,
    });

    await this.store.logAudit({
      tenantId: input.tenantId,
      resourceType: 'model',
      resourceId: created.modelId,
      action: 'model_created',
      actorType: input.actorType ?? 'user',
      actorId: input.actorId ?? 'system',
      outcome: 'ALLOWED',
      metadata: {
        provider,
        modelName,
        hasCredential: Boolean(credentialId),
        isDefault: created.isDefault,
      },
      ipAddress: input.ipAddress ?? null,
    });

    return created;
  }

  async listModels(
    tenantId: string,
    options?: {includeDisabled?: boolean; provider?: ProviderId}
  ): Promise<ModelConfigRecord[]> {
    return this.store.listModelConfigs(tenantId, options);
  }

  async getModel(tenantId: string, modelId: string): Promise<ModelConfigRecord | null> {
    return this.store.getModelConfigById(tenantId, modelId);
  }

  async listCredentials(tenantId: string): Promise<CredentialMetadataRecord[]> {
    return this.store.listCredentialMetadata(tenantId);
  }

  async updateModel(
    tenantId: string,
    modelId: string,
    patch: {
      displayName?: string;
      modelName?: string;
      endpointUrl?: string | null;
      isDefault?: boolean;
      isEnabled?: boolean;
      capabilities?: Partial<ModelCapabilities>;
      pricing?: Partial<ModelPricing>;
      limits?: Partial<ModelLimits>;
      customHttp?: CustomHttpConfig | null;
    },
    actor: {actorType?: 'user' | 'api_key' | 'system'; actorId?: string; ipAddress?: string | null} = {}
  ): Promise<ModelConfigRecord | null> {
    if (patch.customHttp !== undefined && patch.customHttp !== null) {
      const validation = validateCustomHttpConfig(patch.customHttp);
      if (!validation.valid) {
        throw new ModelGatewayError(
          validation.error || 'Invalid custom HTTP configuration.',
          400,
          'INVALID_CUSTOM_HTTP_CONFIG'
        );
      }
    }
    const existing = await this.store.getModelConfigById(tenantId, modelId);
    if (!existing) return null;
    if (existing.provider === 'custom_http' && patch.endpointUrl !== undefined && patch.endpointUrl) {
      const checked = await validateModelEndpointUrl('custom_http', patch.endpointUrl, this.guardOptions);
      if (checked.dispatcher && typeof (checked.dispatcher as any).close === 'function') {
        void (checked.dispatcher as any).close().catch(() => {});
      }
    }
    const updated = await this.store.updateModelConfig(tenantId, modelId, patch);
    if (!updated) return null;

    await this.store.logAudit({
      tenantId,
      resourceType: 'model',
      resourceId: modelId,
      action: 'model_updated',
      actorType: actor.actorType ?? 'user',
      actorId: actor.actorId ?? 'system',
      outcome: 'ALLOWED',
      metadata: {
        updatedFields: Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined),
        isDefault: updated.isDefault,
        isEnabled: updated.isEnabled,
      },
      ipAddress: actor.ipAddress ?? null,
    });

    void notifyMonitoringEvent({
      tenantId,
      eventType: 'on_model_change',
      resourceId: modelId,
    });

    return updated;
  }

  async rotateModelCredential(input: {
    tenantId: string;
    modelId: string;
    apiKey: string;
    actorType?: 'user' | 'api_key' | 'system';
    actorId?: string;
    ipAddress?: string | null;
  }): Promise<ModelConfigRecord | null> {
    const model = await this.store.getModelConfigById(input.tenantId, input.modelId);
    if (!model) return null;

    const encrypted = this.vault.encrypt({
      tenantId: input.tenantId,
      provider: model.provider,
      plaintextSecret: input.apiKey,
    });

    let credentialId = model.credentialId;
    if (credentialId) {
      await this.store.rotateCredential({
        tenantId: input.tenantId,
        credentialId,
        ciphertextB64: encrypted.ciphertextB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
        keyVersion: encrypted.keyVersion,
        maskedPreview: encrypted.maskedPreview,
      });
    } else {
      const cred = await this.store.createCredential({
        tenantId: input.tenantId,
        label: `${model.displayName} key`,
        provider: model.provider,
        ciphertextB64: encrypted.ciphertextB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
        keyVersion: encrypted.keyVersion,
        maskedPreview: encrypted.maskedPreview,
        createdByUserId: input.actorId ?? null,
      });
      credentialId = cred.credentialId;
      await this.store.updateModelConfig(input.tenantId, input.modelId, {credentialId});
    }

    await this.store.logAudit({
      tenantId: input.tenantId,
      resourceType: 'credential',
      resourceId: credentialId,
      action: 'credential_rotated',
      actorType: input.actorType ?? 'user',
      actorId: input.actorId ?? 'system',
      outcome: 'ALLOWED',
      metadata: {modelId: input.modelId, provider: model.provider},
      ipAddress: input.ipAddress ?? null,
    });

    return this.store.getModelConfigById(input.tenantId, input.modelId);
  }

  async revokeModelCredential(
    tenantId: string,
    modelId: string,
    actor: {actorType?: 'user' | 'api_key' | 'system'; actorId?: string; ipAddress?: string | null} = {}
  ): Promise<boolean> {
    const model = await this.store.getModelConfigById(tenantId, modelId);
    if (!model || !model.credentialId) return false;
    const ok = await this.store.revokeCredential(tenantId, model.credentialId);
    if (ok) {
      await this.store.logAudit({
        tenantId,
        resourceType: 'credential',
        resourceId: model.credentialId,
        action: 'credential_revoked',
        actorType: actor.actorType ?? 'user',
        actorId: actor.actorId ?? 'system',
        outcome: 'ALLOWED',
        metadata: {modelId, provider: model.provider},
        ipAddress: actor.ipAddress ?? null,
      });
    }
    return ok;
  }

  async deleteModel(
    tenantId: string,
    modelId: string,
    actor: {actorType?: 'user' | 'api_key' | 'system'; actorId?: string; ipAddress?: string | null} = {}
  ): Promise<boolean> {
    const model = await this.store.getModelConfigById(tenantId, modelId);
    if (!model) return false;

    if (model.credentialId) {
      await this.store.revokeCredential(tenantId, model.credentialId);
    }
    const deleted = await this.store.deleteModelConfig(tenantId, modelId);
    if (deleted) {
      await this.store.logAudit({
        tenantId,
        resourceType: 'model',
        resourceId: modelId,
        action: 'model_deleted',
        actorType: actor.actorType ?? 'user',
        actorId: actor.actorId ?? 'system',
        outcome: 'ALLOWED',
        metadata: {provider: model.provider, modelName: model.modelName},
        ipAddress: actor.ipAddress ?? null,
      });
    }
    return deleted;
  }

  private async resolveModelAndSecret(
    tenantId: string,
    modelId?: string | null
  ): Promise<{model: ModelConfigRecord; apiKey: string | null; adapter: ModelProvider}> {
    const model = modelId
      ? await this.store.getModelConfigById(tenantId, modelId)
      : await this.store.getDefaultModelConfig(tenantId);

    if (!model) {
      throw new ModelGatewayError(
        modelId ? 'Configured model not found for this workspace.' : 'No enabled model is configured. Add a model in Models.',
        404,
        'MODEL_NOT_FOUND'
      );
    }
    if (!model.isEnabled) {
      throw new ModelGatewayError('Selected model is currently disabled.', 400, 'MODEL_DISABLED');
    }
    this.assertProviderEnabled(model.provider);

    let apiKey: string | null = null;
    if (model.credentialId) {
      const encRow = await this.store.getEncryptedCredentialInternal(tenantId, model.credentialId);
      if (!encRow || encRow.status !== 'active') {
        throw new ModelGatewayError(
          'Model credential has been revoked. Rotate or replace the API key.',
          401,
          'CREDENTIAL_REVOKED'
        );
      }
      apiKey = this.vault.decrypt({
        tenantId,
        provider: encRow.provider,
        ciphertextB64: encRow.ciphertextB64,
        ivB64: encRow.ivB64,
        authTagB64: encRow.authTagB64,
      });
    } else if (
      model.provider === 'openai' ||
      model.provider === 'anthropic' ||
      model.provider === 'gemini'
    ) {
      throw new ModelGatewayError(
        `Model "${model.displayName}" is missing an active API credential.`,
        401,
        'MISSING_CREDENTIAL'
      );
    }

    return {model, apiKey, adapter: this.getAdapter(model.provider)};
  }

  async testConnection(
    tenantId: string,
    modelId: string,
    actor: {actorType?: 'user' | 'api_key' | 'system'; actorId?: string; ipAddress?: string | null} = {}
  ): Promise<{ok: boolean; latencyMs: number; error?: string; preview?: string; model: ModelConfigRecord}> {
    const {model, apiKey, adapter} = await this.resolveModelAndSecret(tenantId, modelId);

    this.acquireSlot(tenantId);
    let result: {ok: boolean; latencyMs: number; error?: string; preview?: string};
    try {
      result = await adapter.testConnection({
        modelName: model.modelName,
        endpointUrl: model.endpointUrl,
        apiKey,
        timeoutMs: Math.min(15_000, model.limits.timeoutMs),
        customHttp: model.customHttp,
      });
    } finally {
      this.releaseSlot(tenantId);
    }

    const safeErr = result.error ? sanitizeSecretFromMessage(result.error, [apiKey]) : null;
    const updated =
      (await this.store.updateModelConfig(tenantId, modelId, {
        lastTestedAt: new Date().toISOString(),
        lastTestStatus: result.ok ? 'ok' : 'error',
        lastTestError: safeErr,
      })) ?? model;

    await this.store.logAudit({
      tenantId,
      resourceType: 'model',
      resourceId: modelId,
      action: 'model_tested',
      actorType: actor.actorType ?? 'user',
      actorId: actor.actorId ?? 'system',
      outcome: result.ok ? 'ALLOWED' : 'ERROR',
      metadata: {provider: model.provider, ok: result.ok, latencyMs: result.latencyMs},
      ipAddress: actor.ipAddress ?? null,
    });

    return {
      ok: result.ok,
      latencyMs: result.latencyMs,
      ...(result.preview !== undefined ? {preview: result.preview} : {}),
      ...(safeErr ? {error: safeErr} : {}),
      model: updated,
    };
  }

  async complete(input: {
    tenantId: string;
    modelId?: string | null;
    messages: ChatMessage[];
    temperature?: number;
    maxOutputTokens?: number;
    signal?: AbortSignal;
  }): Promise<{model: ModelConfigRecord; response: ModelCompletionResponse}> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const {model, apiKey, adapter} = await this.resolveModelAndSecret(input.tenantId, input.modelId);
    this.acquireSlot(input.tenantId);
    try {
      const response = await adapter.complete({
        modelName: model.modelName,
        endpointUrl: model.endpointUrl,
        apiKey,
        messages: input.messages,
        temperature: input.temperature,
        maxOutputTokens: Math.min(
          model.limits.maxOutputTokens,
          input.maxOutputTokens ?? model.limits.maxOutputTokens
        ),
        timeoutMs: model.limits.timeoutMs,
        maxResponseBytes: model.limits.maxResponseBytes,
        signal: input.signal,
        customHttp: model.customHttp,
      });
      const modeledCostUsd = calculateEstimatedCostUsd(response.usage, model.pricing);
      const hasActualCost =
        typeof response.actualCostUsd === 'number' && Number.isFinite(response.actualCostUsd);
      const resolvedCostSource: 'litellm' | 'customer_configured' | 'unknown' = hasActualCost
        ? (response.costSource ?? 'litellm')
        : model.pricing.source === 'customer_configured'
          ? 'customer_configured'
          : 'unknown';
      const estimatedCostUsd = hasActualCost ? response.actualCostUsd! : modeledCostUsd;

      void emitObservedTrace({
        tenantId: input.tenantId,
        operationType: 'byom_inference',
        status: 'ok',
        provider: model.provider,
        modelName: model.modelName,
        modelId: model.modelId,
        inputTokens: response.usage.inputTokens ?? 0,
        outputTokens: response.usage.outputTokens ?? 0,
        estimatedCostUsd,
        costSource: resolvedCostSource,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          finishReason: response.finishReason,
          ...(hasActualCost ? {actualCostUsd: response.actualCostUsd} : {}),
        },
      });
      return {
        model,
        response: {
          ...response,
          estimatedCostUsd,
          actualCostUsd: hasActualCost ? response.actualCostUsd : null,
          costSource: resolvedCostSource,
        },
      };
    } catch (err) {
      const safeErr =
        err instanceof ModelGatewayError
          ? new ModelGatewayError(sanitizeSecretFromMessage(err.message, [apiKey]), err.statusCode, err.code)
          : new ModelGatewayError(
              sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Model inference failed.', [apiKey]),
              502,
              'PROVIDER_ERROR'
            );
      void emitObservedTrace({
        tenantId: input.tenantId,
        operationType: 'byom_inference',
        status: 'error',
        errorCategory: safeErr.code === 'PROVIDER_TIMEOUT' ? 'timeout' : 'upstream_provider_error',
        errorMessage: safeErr.message,
        provider: model.provider,
        modelName: model.modelName,
        modelId: model.modelId,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          errorCode: safeErr.code,
        },
      });
      throw safeErr;
    } finally {
      this.releaseSlot(input.tenantId);
    }
  }

  async *stream(input: {
    tenantId: string;
    modelId?: string | null;
    messages: ChatMessage[];
    temperature?: number;
    maxOutputTokens?: number;
    signal?: AbortSignal;
  }): AsyncGenerator<
    {model: ModelConfigRecord; chunk: ModelStreamChunk; estimatedCostUsd?: number | null},
    void,
    unknown
  > {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const {model, apiKey, adapter} = await this.resolveModelAndSecret(input.tenantId, input.modelId);
    this.acquireSlot(input.tenantId);

    let firstTokenLatencyMs: number | null = null;
    let chunksEmitted = 0;
    let outputChars = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let estimatedCostUsd: number | null = null;
    let traceStatus: 'ok' | 'error' = 'ok';
    let errorCategory: 'none' | 'timeout' | 'upstream_provider_error' | null = null;
    let errorMessage: string | null = null;
    let streamOutcome: 'completed' | 'client_disconnected' | 'cancelled' | 'error' = 'completed';

    try {
      for await (const chunk of adapter.stream({
        modelName: model.modelName,
        endpointUrl: model.endpointUrl,
        apiKey,
        messages: input.messages,
        temperature: input.temperature,
        maxOutputTokens: Math.min(
          model.limits.maxOutputTokens,
          input.maxOutputTokens ?? model.limits.maxOutputTokens
        ),
        timeoutMs: model.limits.timeoutMs,
        maxResponseBytes: model.limits.maxResponseBytes,
        signal: input.signal,
        customHttp: model.customHttp,
      })) {
        if (chunk.type === 'delta' && chunk.text) {
          if (firstTokenLatencyMs === null) {
            firstTokenLatencyMs = Math.round(performance.now() - t0);
          }
          chunksEmitted += 1;
          outputChars += chunk.text.length;
        }
        if (chunk.usage) {
          inputTokens = chunk.usage.inputTokens ?? inputTokens;
          outputTokens = chunk.usage.outputTokens ?? outputTokens;
          estimatedCostUsd = calculateEstimatedCostUsd(chunk.usage, model.pricing);
        }
        yield {
          model,
          chunk,
          estimatedCostUsd:
            chunk.usage ? calculateEstimatedCostUsd(chunk.usage, model.pricing) : undefined,
        };
      }
      if (input.signal?.aborted) {
        streamOutcome = 'client_disconnected';
      }
    } catch (err) {
      if (input.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        streamOutcome = 'cancelled';
        traceStatus = 'error';
        errorCategory = 'timeout';
        errorMessage = 'Stream aborted before completion.';
      } else {
        streamOutcome = 'error';
        traceStatus = 'error';
      }
      if (err instanceof ModelGatewayError) {
        const safeMsg = sanitizeSecretFromMessage(err.message, [apiKey]);
        if (streamOutcome === 'error') {
          errorCategory = err.code === 'PROVIDER_TIMEOUT' ? 'timeout' : 'upstream_provider_error';
          errorMessage = safeMsg;
        }
        throw new ModelGatewayError(safeMsg, err.statusCode, err.code);
      }
      const safeMsg = sanitizeSecretFromMessage(
        err instanceof Error ? err.message : 'Model stream failed.',
        [apiKey]
      );
      if (streamOutcome === 'error') {
        errorCategory = 'upstream_provider_error';
        errorMessage = safeMsg;
      }
      throw new ModelGatewayError(safeMsg, 502, 'PROVIDER_ERROR');
    } finally {
      if (streamOutcome === 'completed' && input.signal?.aborted) {
        streamOutcome = 'client_disconnected';
      }
      const durationMs = Math.round(performance.now() - t0);
      void emitObservedTrace({
        tenantId: input.tenantId,
        operationType: 'byom_inference',
        status: traceStatus,
        errorCategory,
        errorMessage,
        provider: model.provider,
        modelName: model.modelName,
        modelId: model.modelId,
        inputTokens,
        outputTokens,
        estimatedCostUsd,
        costSource: model.pricing.source === 'customer_configured' ? 'customer_configured' : 'unknown',
        durationMs,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          streaming: true,
          streamOutcome,
          ttftMs: firstTokenLatencyMs,
          chunksEmitted,
          outputChars,
        },
      });
      this.releaseSlot(input.tenantId);
    }
  }
}
