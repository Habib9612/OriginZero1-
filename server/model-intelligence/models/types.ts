/**
 * OriginZero Model Intelligence — Phase 5 BYOM Provider & Registry Types.
 */

export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openai_compatible'
  | 'ollama'
  | 'litellm'
  | 'llamafactory'
  | 'local_lora'
  | 'custom_http';

export interface CustomHttpConfig {
  requestTemplate: string;
  responsePath: string;
  headers?: Record<string, string>;
  authType?: 'none' | 'bearer' | 'custom_header';
  authHeaderName?: string;
  method?: 'POST';
}

export interface ProviderDescriptor {
  id: ProviderId;
  displayName: string;
  implemented: boolean;
  requiresApiKey: boolean;
  requiresEndpointUrl: boolean;
  defaultEndpointUrl: string | null;
  authHeaderType: 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'optional_bearer' | 'none';
  supportsStreaming: boolean;
  supportsToolCalling: boolean | 'unknown';
  suggestedModels: string[];
  notes: string;
}

export interface ModelCapabilities {
  contextWindow: number | null;
  maxOutputTokens: number | null;
  supportsStreaming: boolean | 'unknown';
  supportsToolCalling: boolean | 'unknown';
  inputModalities: string[];
  outputModalities: string[];
  capabilityStatus: 'verified' | 'configurable' | 'unknown';
}

export interface ModelPricing {
  inputCostPer1MTokensUsd: number | null;
  outputCostPer1MTokensUsd: number | null;
  currency: 'USD';
  source: 'customer_configured' | 'unknown';
}

export interface ModelLimits {
  maxContextChars: number;
  maxOutputTokens: number;
  timeoutMs: number;
  maxResponseBytes: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface ModelCompletionRequest {
  modelName: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  endpointUrl?: string | null;
  apiKey?: string | null;
  maxResponseBytes?: number;
  customHttp?: CustomHttpConfig | null;
}

export interface ModelCompletionResponse {
  provider: ProviderId;
  modelName: string;
  content: string;
  finishReason: string | null;
  usage: TokenUsage;
  latencyMs: number;
  estimatedCostUsd: number | null;
  actualCostUsd?: number | null;
  costSource?: 'litellm' | 'customer_configured' | 'unknown';
}

export interface ModelStreamChunk {
  type: 'delta' | 'usage' | 'done';
  text?: string;
  usage?: TokenUsage;
  finishReason?: string | null;
}

export interface ModelProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  validateConfig(config: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    customHttp?: CustomHttpConfig | null;
  }): {valid: boolean; error?: string};
  testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
    customHttp?: CustomHttpConfig | null;
  }): Promise<{ok: boolean; latencyMs: number; error?: string; preview?: string}>;
  complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse>;
  stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown>;
}

export interface CredentialMetadataRecord {
  credentialId: string;
  tenantId: string;
  label: string;
  provider: ProviderId;
  keyVersion: number;
  maskedPreview: string;
  status: 'active' | 'revoked';
  createdByUserId: string | null;
  lastRotatedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedCredentialRow extends CredentialMetadataRecord {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
}

export interface ModelConfigRecord {
  modelId: string;
  tenantId: string;
  projectId: string | null;
  provider: ProviderId;
  modelName: string;
  displayName: string;
  endpointUrl: string | null;
  credentialId: string | null;
  credentialMaskedPreview: string | null;
  credentialStatus: 'active' | 'revoked' | 'none';
  isDefault: boolean;
  isEnabled: boolean;
  capabilities: ModelCapabilities;
  pricing: ModelPricing;
  limits: ModelLimits;
  customHttp?: CustomHttpConfig | null;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
  configurationStatus: 'configured' | 'missing_credential' | 'credential_revoked' | 'disabled';
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelUsageRecord {
  usageId: string;
  tenantId: string;
  projectId: string | null;
  workspaceId: string | null;
  conversationId: string | null;
  requestId: string;
  modelId: string | null;
  provider: ProviderId;
  modelName: string;
  actorType: 'user' | 'api_key' | 'system';
  actorId: string;
  inputTokens: number | null;
  outputTokens: number | null;
  retrievalLatencyMs: number;
  inferenceLatencyMs: number;
  totalLatencyMs: number;
  retrievalResultCount: number;
  estimatedCostUsd: number | null;
  actualCostUsd?: number | null;
  costSource?: string | null;
  errorCode: string | null;
  createdAt: string;
}

export class ModelGatewayError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'MODEL_GATEWAY_ERROR') {
    super(message);
    this.name = 'ModelGatewayError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
