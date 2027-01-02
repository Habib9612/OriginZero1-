/**
 * OriginZero Model Intelligence — Provider-Independent BYOM Model Adapters.
 *
 * Implemented adapters (zero extra SDK dependencies — official REST APIs):
 *  1. OpenAI (`openai`)
 *  2. Anthropic (`anthropic`)
 *  3. Google Gemini (`gemini`, via `x-goog-api-key` header)
 *  4. OpenAI-compatible endpoints (`openai_compatible`)
 *  5. Ollama-compatible self-hosted endpoints (`ollama`)
 *
 * Does NOT invent token counts, capabilities, or pricing metadata.
 */
import {sanitizeSecretFromMessage} from './credentialVault.ts';
import {pythonServiceClient, type PythonServiceClient} from '../../python/pythonClient.ts';
import {
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  readBoundedText,
  safeProviderFetch,
  type EndpointGuardOptions,
} from './endpointGuard.ts';
import {
  ModelGatewayError,
  type ChatMessage,
  type CustomHttpConfig,
  type ModelCompletionRequest,
  type ModelCompletionResponse,
  type ModelProvider,
  type ModelStreamChunk,
  type ProviderDescriptor,
  type ProviderId,
  type TokenUsage,
} from './types.ts';

export const PROVIDER_CATALOG: ProviderDescriptor[] = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    implemented: true,
    requiresApiKey: true,
    requiresEndpointUrl: false,
    defaultEndpointUrl: 'https://api.openai.com/v1',
    authHeaderType: 'bearer',
    supportsStreaming: true,
    supportsToolCalling: true,
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
    notes: 'Uses official OpenAI Chat Completions API with SSE streaming and usage reporting.',
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    implemented: true,
    requiresApiKey: true,
    requiresEndpointUrl: false,
    defaultEndpointUrl: 'https://api.anthropic.com/v1',
    authHeaderType: 'x-api-key',
    supportsStreaming: true,
    supportsToolCalling: true,
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-latest'],
    notes: 'Uses official Anthropic Messages API (anthropic-version: 2023-06-01) with SSE streaming.',
  },
  {
    id: 'gemini',
    displayName: 'Google Gemini',
    implemented: true,
    requiresApiKey: true,
    requiresEndpointUrl: false,
    defaultEndpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    authHeaderType: 'x-goog-api-key',
    supportsStreaming: true,
    supportsToolCalling: true,
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    notes: 'Uses official Gemini REST API with x-goog-api-key header authentication and SSE streaming.',
  },
  {
    id: 'openai_compatible',
    displayName: 'OpenAI-Compatible',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: true,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Connects to any OpenAI-compatible /v1/chat/completions endpoint (vLLM, Together, Groq, OpenRouter, etc.).',
  },
  {
    id: 'ollama',
    displayName: 'Ollama (Self-Hosted)',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: 'http://127.0.0.1:11434',
    authHeaderType: 'none',
    supportsStreaming: true,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Connects to self-hosted Ollama /api/chat (NDJSON streaming). Local loopback requires ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true.',
  },
  {
    id: 'litellm',
    displayName: 'LiteLLM Proxy',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: false,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: true,
    supportsToolCalling: true,
    suggestedModels: ['gpt-4o-mini', 'claude-sonnet-4-20250514', 'gemini/gemini-2.5-flash'],
    notes: 'Routes through the optional LiteLLM proxy sidecar and captures real per-request cost via x-litellm-response-cost. Requires LITELLM_ENABLED=true.',
  },
  {
    id: 'llamafactory',
    displayName: 'LLaMA-Factory (Local Adapter)',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: false,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: true,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Serves local LoRA/QLoRA adapters via llamafactory-cli api (OpenAI-compatible). Requires LLAMAFACTORY_ENABLED=true and a GPU host.',
  },
  {
    id: 'local_lora',
    displayName: 'Local LoRA (Python Sidecar)',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: false,
    defaultEndpointUrl: null,
    authHeaderType: 'none',
    supportsStreaming: false,
    supportsToolCalling: false,
    suggestedModels: [],
    notes: 'Runs inference against self-hosted LoRA adapters trained in python-engine via POST /infer. Requires ORIGINZERO_LOCAL_FINETUNING_ENABLED=true and PYTHON_SERVICE_ENABLED=true.',
  },
  {
    id: 'custom_http',
    displayName: 'Custom HTTP Endpoint',
    implemented: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: false,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: "Any model behind an HTTP endpoint. Configure request/response templates to map your model's API to OriginZero.",
  },
];

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function splitSystemMessage(messages: ChatMessage[]): {
  system: string;
  rest: Array<{role: 'user' | 'assistant'; content: string}>;
} {
  const systemParts: string[] = [];
  const rest: Array<{role: 'user' | 'assistant'; content: string}> = [];
  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
    } else {
      rest.push({role: m.role, content: m.content});
    }
  }
  return {system: systemParts.join('\n\n'), rest};
}

function toSafeProviderHttpError(status: number, bodyText: string, apiKey?: string | null): ModelGatewayError {
  const sanitized = sanitizeSecretFromMessage(bodyText.slice(0, 300), [apiKey]);
  if (status === 401 || status === 403) {
    return new ModelGatewayError('Provider rejected API credentials or access.', 401, 'PROVIDER_AUTH_FAILED');
  }
  if (status === 429) {
    return new ModelGatewayError('Provider rate limit exceeded.', 429, 'PROVIDER_RATE_LIMITED');
  }
  if (status === 404) {
    return new ModelGatewayError('Requested model or endpoint was not found by the provider.', 404, 'MODEL_NOT_FOUND');
  }
  return new ModelGatewayError(
    `Provider returned HTTP ${status}${sanitized ? `: ${sanitized}` : ''}`,
    502,
    'PROVIDER_ERROR'
  );
}

async function* iterateSseData(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): AsyncGenerator<string, void, unknown> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ModelGatewayError('Provider stream exceeded maximum allowed size.', 502, 'RESPONSE_TOO_LARGE');
    }
    buffer += decoder.decode(value, {stream: true});
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('data:')) {
        yield line.slice(5).trim();
      }
    }
  }
  if (buffer.startsWith('data:')) {
    yield buffer.slice(5).trim();
  }
}

async function* iterateNdjson(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): AsyncGenerator<string, void, unknown> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ModelGatewayError('Provider stream exceeded maximum allowed size.', 502, 'RESPONSE_TOO_LARGE');
    }
    buffer += decoder.decode(value, {stream: true});
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) yield trimmed;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

// ── 1. OpenAI & OpenAI-Compatible Adapter ─────────────────────────────────────

export class OpenAiCompatibleProvider implements ModelProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  private readonly defaultBaseUrl: string | null;
  private readonly requireKey: boolean;
  private readonly guardOptions: EndpointGuardOptions;

  constructor(
    id: 'openai' | 'openai_compatible' | 'litellm' | 'llamafactory',
    displayName: string,
    defaultBaseUrl: string | null,
    requireKey: boolean,
    guardOptions: EndpointGuardOptions = {}
  ) {
    this.id = id;
    this.displayName = displayName;
    this.defaultBaseUrl = defaultBaseUrl;
    this.requireKey = requireKey;
    this.guardOptions = guardOptions;
  }

  validateConfig(config: {modelName: string; endpointUrl?: string | null; apiKey?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    if (this.requireKey && !config.apiKey?.trim()) {
      return {valid: false, error: `${this.displayName} API key is required.`};
    }
    const base = (config.endpointUrl || this.defaultBaseUrl || '').trim();
    if (!base) return {valid: false, error: 'Endpoint URL is required.'};
    return {valid: true};
  }

  protected resolveDefaultBaseUrl(): string {
    return this.defaultBaseUrl || '';
  }

  protected resolveEffectiveApiKey(apiKey?: string | null): string | null {
    return apiKey?.trim() || null;
  }

  protected resolveChatUrl(endpointUrl?: string | null): string {
    const raw = trimTrailingSlash((endpointUrl || this.resolveDefaultBaseUrl()).trim());
    if (raw.endsWith('/chat/completions')) return raw;
    if (raw.endsWith('/v1')) return `${raw}/chat/completions`;
    return `${raw}/v1/chat/completions`;
  }

  async testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) {
    const start = performance.now();
    try {
      await this.complete({
        modelName: request.modelName,
        endpointUrl: request.endpointUrl,
        apiKey: request.apiKey,
        messages: [{role: 'user', content: 'ping'}],
        maxOutputTokens: 8,
        temperature: 0,
        timeoutMs: request.timeoutMs ?? 12_000,
        signal: request.signal,
      });
      return {ok: true, latencyMs: Math.round(performance.now() - start)};
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Connection failed.', [
          request.apiKey,
        ]),
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const url = this.resolveChatUrl(request.endpointUrl);
    const headers: Record<string, string> = {'content-type': 'application/json'};
    const effectiveKey = this.resolveEffectiveApiKey(request.apiKey);
    if (effectiveKey) {
      headers.authorization = `Bearer ${effectiveKey}`;
    }

    const body = JSON.stringify({
      model: request.modelName,
      messages: request.messages,
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxOutputTokens ?? 1024,
      stream: false,
    });

    const {response, cleanup} = await safeProviderFetch({
      provider: this.id,
      url,
      method: 'POST',
      headers,
      body,
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      const text = await readBoundedText(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      );
      if (!response.ok) {
        throw toSafeProviderHttpError(response.status, text, effectiveKey);
      }
      const data = JSON.parse(text) as any;
      const choice = data?.choices?.[0];
      const content = typeof choice?.message?.content === 'string' ? choice.message.content : '';
      const usage: TokenUsage = {
        inputTokens: typeof data?.usage?.prompt_tokens === 'number' ? data.usage.prompt_tokens : null,
        outputTokens:
          typeof data?.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : null,
      };
      const headerCost = this.extractActualCostUsd(response, data);
      return {
        provider: this.id,
        modelName: typeof data?.model === 'string' ? data.model : request.modelName,
        content,
        finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
        usage,
        latencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: headerCost,
        ...(headerCost !== null ? {actualCostUsd: headerCost, costSource: 'litellm' as const} : {}),
      };
    } finally {
      cleanup();
    }
  }

  protected extractActualCostUsd(_response: {headers: {get(name: string): string | null}}, _data: any): number | null {
    return null;
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const url = this.resolveChatUrl(request.endpointUrl);
    const headers: Record<string, string> = {'content-type': 'application/json'};
    if (request.apiKey?.trim()) {
      headers.authorization = `Bearer ${request.apiKey.trim()}`;
    }

    const body = JSON.stringify({
      model: request.modelName,
      messages: request.messages,
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxOutputTokens ?? 1024,
      stream: true,
      stream_options: {include_usage: true},
    });

    const {response, cleanup} = await safeProviderFetch({
      provider: this.id,
      url,
      method: 'POST',
      headers,
      body,
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      if (!response.ok) {
        const text = await readBoundedText(response.body as ReadableStream<Uint8Array> | null, 65_536);
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }

      const maxBytes = request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
      for await (const raw of iterateSseData(
        response.body as ReadableStream<Uint8Array> | null,
        maxBytes
      )) {
        if (!raw || raw === '[DONE]') {
          yield {type: 'done'};
          return;
        }
        let parsed: any;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          yield {type: 'delta', text: delta};
        }
        if (parsed?.usage) {
          yield {
            type: 'usage',
            usage: {
              inputTokens:
                typeof parsed.usage.prompt_tokens === 'number' ? parsed.usage.prompt_tokens : null,
              outputTokens:
                typeof parsed.usage.completion_tokens === 'number'
                  ? parsed.usage.completion_tokens
                  : null,
            },
          };
        }
        const finish = parsed?.choices?.[0]?.finish_reason;
        if (typeof finish === 'string' && finish.length > 0) {
          yield {type: 'done', finishReason: finish};
        }
      }
      yield {type: 'done'};
    } finally {
      cleanup();
    }
  }
}

// ── 2. Anthropic Messages API Adapter ─────────────────────────────────────────

export class AnthropicProvider implements ModelProvider {
  readonly id: ProviderId = 'anthropic';
  readonly displayName = 'Anthropic';
  private readonly guardOptions: EndpointGuardOptions;

  constructor(guardOptions: EndpointGuardOptions = {}) {
    this.guardOptions = guardOptions;
  }

  validateConfig(config: {modelName: string; endpointUrl?: string | null; apiKey?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    if (!config.apiKey?.trim()) return {valid: false, error: 'Anthropic API key is required.'};
    return {valid: true};
  }

  private resolveUrl(endpointUrl?: string | null): string {
    const raw = trimTrailingSlash((endpointUrl || 'https://api.anthropic.com/v1').trim());
    if (raw.endsWith('/messages')) return raw;
    if (raw.endsWith('/v1')) return `${raw}/messages`;
    return `${raw}/v1/messages`;
  }

  async testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) {
    const start = performance.now();
    try {
      await this.complete({
        modelName: request.modelName,
        endpointUrl: request.endpointUrl,
        apiKey: request.apiKey,
        messages: [{role: 'user', content: 'ping'}],
        maxOutputTokens: 8,
        temperature: 0,
        timeoutMs: request.timeoutMs ?? 12_000,
        signal: request.signal,
      });
      return {ok: true, latencyMs: Math.round(performance.now() - start)};
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Connection failed.', [
          request.apiKey,
        ]),
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const {system, rest} = splitSystemMessage(request.messages);
    const body = JSON.stringify({
      model: request.modelName,
      max_tokens: request.maxOutputTokens ?? 1024,
      temperature: request.temperature ?? 0.2,
      ...(system ? {system} : {}),
      messages: rest,
      stream: false,
    });

    const {response, cleanup} = await safeProviderFetch({
      provider: 'anthropic',
      url: this.resolveUrl(request.endpointUrl),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': request.apiKey?.trim() ?? '',
        'anthropic-version': '2023-06-01',
      },
      body,
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      const text = await readBoundedText(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      );
      if (!response.ok) {
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }
      const data = JSON.parse(text) as any;
      const content = Array.isArray(data?.content)
        ? data.content
            .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
            .map((part: any) => part.text)
            .join('')
        : '';
      return {
        provider: 'anthropic',
        modelName: typeof data?.model === 'string' ? data.model : request.modelName,
        content,
        finishReason: typeof data?.stop_reason === 'string' ? data.stop_reason : null,
        usage: {
          inputTokens:
            typeof data?.usage?.input_tokens === 'number' ? data.usage.input_tokens : null,
          outputTokens:
            typeof data?.usage?.output_tokens === 'number' ? data.usage.output_tokens : null,
        },
        latencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: null,
      };
    } finally {
      cleanup();
    }
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const {system, rest} = splitSystemMessage(request.messages);
    const body = JSON.stringify({
      model: request.modelName,
      max_tokens: request.maxOutputTokens ?? 1024,
      temperature: request.temperature ?? 0.2,
      ...(system ? {system} : {}),
      messages: rest,
      stream: true,
    });

    const {response, cleanup} = await safeProviderFetch({
      provider: 'anthropic',
      url: this.resolveUrl(request.endpointUrl),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': request.apiKey?.trim() ?? '',
        'anthropic-version': '2023-06-01',
      },
      body,
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      if (!response.ok) {
        const text = await readBoundedText(response.body as ReadableStream<Uint8Array> | null, 65_536);
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }
      let inputTokens: number | null = null;
      let outputTokens: number | null = null;

      for await (const raw of iterateSseData(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      )) {
        if (!raw) continue;
        let parsed: any;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        if (parsed.type === 'message_start' && typeof parsed.message?.usage?.input_tokens === 'number') {
          inputTokens = parsed.message.usage.input_tokens;
        } else if (parsed.type === 'content_block_delta' && typeof parsed.delta?.text === 'string') {
          yield {type: 'delta', text: parsed.delta.text};
        } else if (parsed.type === 'message_delta') {
          if (typeof parsed.usage?.output_tokens === 'number') {
            outputTokens = parsed.usage.output_tokens;
          }
          yield {type: 'usage', usage: {inputTokens, outputTokens}};
        } else if (parsed.type === 'message_stop') {
          yield {type: 'done'};
          return;
        }
      }
      yield {type: 'done'};
    } finally {
      cleanup();
    }
  }
}

// ── 3. Google Gemini REST API Adapter (x-goog-api-key header) ─────────────────

export class GeminiProvider implements ModelProvider {
  readonly id: ProviderId = 'gemini';
  readonly displayName = 'Google Gemini';
  private readonly guardOptions: EndpointGuardOptions;

  constructor(guardOptions: EndpointGuardOptions = {}) {
    this.guardOptions = guardOptions;
  }

  validateConfig(config: {modelName: string; endpointUrl?: string | null; apiKey?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    if (!config.apiKey?.trim()) return {valid: false, error: 'Google Gemini API key is required.'};
    return {valid: true};
  }

  private resolveUrl(modelName: string, stream: boolean, endpointUrl?: string | null): string {
    const base = trimTrailingSlash(
      (endpointUrl || 'https://generativelanguage.googleapis.com/v1beta').trim()
    );
    const cleanModel = encodeURIComponent(modelName.replace(/^models\//, ''));
    return stream
      ? `${base}/models/${cleanModel}:streamGenerateContent?alt=sse`
      : `${base}/models/${cleanModel}:generateContent`;
  }

  private buildBody(request: ModelCompletionRequest): string {
    const {system, rest} = splitSystemMessage(request.messages);
    return JSON.stringify({
      ...(system ? {systemInstruction: {parts: [{text: system}]}} : {}),
      contents: rest.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{text: m.content}],
      })),
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? 1024,
      },
    });
  }

  async testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) {
    const start = performance.now();
    try {
      await this.complete({
        modelName: request.modelName,
        endpointUrl: request.endpointUrl,
        apiKey: request.apiKey,
        messages: [{role: 'user', content: 'ping'}],
        maxOutputTokens: 8,
        temperature: 0,
        timeoutMs: request.timeoutMs ?? 12_000,
        signal: request.signal,
      });
      return {ok: true, latencyMs: Math.round(performance.now() - start)};
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Connection failed.', [
          request.apiKey,
        ]),
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const {response, cleanup} = await safeProviderFetch({
      provider: 'gemini',
      url: this.resolveUrl(request.modelName, false, request.endpointUrl),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': request.apiKey?.trim() ?? '',
      },
      body: this.buildBody(request),
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      const text = await readBoundedText(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      );
      if (!response.ok) {
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }
      const data = JSON.parse(text) as any;
      const cand = data?.candidates?.[0];
      const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
      const content = parts
        .filter((p: any) => typeof p?.text === 'string')
        .map((p: any) => p.text)
        .join('');
      return {
        provider: 'gemini',
        modelName: request.modelName,
        content,
        finishReason: typeof cand?.finishReason === 'string' ? cand.finishReason : null,
        usage: {
          inputTokens:
            typeof data?.usageMetadata?.promptTokenCount === 'number'
              ? data.usageMetadata.promptTokenCount
              : null,
          outputTokens:
            typeof data?.usageMetadata?.candidatesTokenCount === 'number'
              ? data.usageMetadata.candidatesTokenCount
              : null,
        },
        latencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: null,
      };
    } finally {
      cleanup();
    }
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const {response, cleanup} = await safeProviderFetch({
      provider: 'gemini',
      url: this.resolveUrl(request.modelName, true, request.endpointUrl),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': request.apiKey?.trim() ?? '',
      },
      body: this.buildBody(request),
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      if (!response.ok) {
        const text = await readBoundedText(response.body as ReadableStream<Uint8Array> | null, 65_536);
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }

      for await (const raw of iterateSseData(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      )) {
        if (!raw) continue;
        let parsed: any;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        const parts = parsed?.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          const text = parts
            .filter((p: any) => typeof p?.text === 'string')
            .map((p: any) => p.text)
            .join('');
          if (text) yield {type: 'delta', text};
        }
        if (parsed?.usageMetadata) {
          yield {
            type: 'usage',
            usage: {
              inputTokens:
                typeof parsed.usageMetadata.promptTokenCount === 'number'
                  ? parsed.usageMetadata.promptTokenCount
                  : null,
              outputTokens:
                typeof parsed.usageMetadata.candidatesTokenCount === 'number'
                  ? parsed.usageMetadata.candidatesTokenCount
                  : null,
            },
          };
        }
      }
      yield {type: 'done'};
    } finally {
      cleanup();
    }
  }
}

// ── 4. Ollama Self-Hosted Adapter (NDJSON streaming) ──────────────────────────

export class OllamaProvider implements ModelProvider {
  readonly id: ProviderId = 'ollama';
  readonly displayName = 'Ollama (Self-Hosted)';
  private readonly guardOptions: EndpointGuardOptions;

  constructor(guardOptions: EndpointGuardOptions = {}) {
    this.guardOptions = guardOptions;
  }

  validateConfig(config: {modelName: string; endpointUrl?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    if (!config.endpointUrl?.trim()) return {valid: false, error: 'Ollama endpoint URL is required.'};
    return {valid: true};
  }

  private resolveChatUrl(endpointUrl?: string | null): string {
    const raw = trimTrailingSlash((endpointUrl || 'http://127.0.0.1:11434').trim());
    if (raw.endsWith('/api/chat')) return raw;
    return `${raw}/api/chat`;
  }

  private resolveTagsUrl(endpointUrl?: string | null): string {
    const raw = trimTrailingSlash((endpointUrl || 'http://127.0.0.1:11434').trim());
    if (raw.endsWith('/api/chat')) return `${raw.slice(0, -9)}/api/tags`;
    return `${raw}/api/tags`;
  }

  async testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) {
    const start = performance.now();
    try {
      const {response, cleanup} = await safeProviderFetch({
        provider: 'ollama',
        url: this.resolveTagsUrl(request.endpointUrl),
        method: 'GET',
        headers: {},
        timeoutMs: request.timeoutMs ?? 8000,
        signal: request.signal,
        guardOptions: this.guardOptions,
      });
      try {
        const text = await readBoundedText(response.body as ReadableStream<Uint8Array> | null, 256_000);
        if (!response.ok) throw toSafeProviderHttpError(response.status, text);
        return {ok: true, latencyMs: Math.round(performance.now() - start)};
      } finally {
        cleanup();
      }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Ollama connection failed.', []),
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const {response, cleanup} = await safeProviderFetch({
      provider: 'ollama',
      url: this.resolveChatUrl(request.endpointUrl),
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        model: request.modelName,
        messages: request.messages,
        stream: false,
        options: {
          temperature: request.temperature ?? 0.2,
          num_predict: request.maxOutputTokens ?? 1024,
        },
      }),
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      const text = await readBoundedText(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      );
      if (!response.ok) throw toSafeProviderHttpError(response.status, text);
      const data = JSON.parse(text) as any;
      return {
        provider: 'ollama',
        modelName: typeof data?.model === 'string' ? data.model : request.modelName,
        content: typeof data?.message?.content === 'string' ? data.message.content : '',
        finishReason: data?.done_reason ?? (data?.done ? 'stop' : null),
        usage: {
          inputTokens: typeof data?.prompt_eval_count === 'number' ? data.prompt_eval_count : null,
          outputTokens: typeof data?.eval_count === 'number' ? data.eval_count : null,
        },
        latencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: null,
      };
    } finally {
      cleanup();
    }
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const {response, cleanup} = await safeProviderFetch({
      provider: 'ollama',
      url: this.resolveChatUrl(request.endpointUrl),
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        model: request.modelName,
        messages: request.messages,
        stream: true,
        options: {
          temperature: request.temperature ?? 0.2,
          num_predict: request.maxOutputTokens ?? 1024,
        },
      }),
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      if (!response.ok) {
        const text = await readBoundedText(response.body as ReadableStream<Uint8Array> | null, 65_536);
        throw toSafeProviderHttpError(response.status, text);
      }

      for await (const line of iterateNdjson(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      )) {
        let parsed: any;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof parsed?.message?.content === 'string' && parsed.message.content.length > 0) {
          yield {type: 'delta', text: parsed.message.content};
        }
        if (parsed?.done) {
          yield {
            type: 'usage',
            usage: {
              inputTokens:
                typeof parsed.prompt_eval_count === 'number' ? parsed.prompt_eval_count : null,
              outputTokens: typeof parsed.eval_count === 'number' ? parsed.eval_count : null,
            },
          };
          yield {type: 'done', finishReason: parsed.done_reason ?? 'stop'};
          return;
        }
      }
      yield {type: 'done'};
    } finally {
      cleanup();
    }
  }
}

export class LiteLlmProvider extends OpenAiCompatibleProvider {
  constructor(guardOptions: EndpointGuardOptions = {}) {
    super('litellm', 'LiteLLM Proxy', null, false, guardOptions);
  }

  protected override resolveDefaultBaseUrl(): string {
    return (process.env.LITELLM_PROXY_URL || '').trim();
  }

  protected override resolveEffectiveApiKey(apiKey?: string | null): string | null {
    return apiKey?.trim() || process.env.LITELLM_MASTER_KEY?.trim() || null;
  }

  override validateConfig(config: {modelName: string; endpointUrl?: string | null; apiKey?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    const base = (config.endpointUrl || this.resolveDefaultBaseUrl()).trim();
    if (!base) {
      return {valid: false, error: 'LITELLM_PROXY_URL or an endpoint URL is required for LiteLLM.'};
    }
    return {valid: true};
  }

  protected override extractActualCostUsd(
    response: {headers: {get(name: string): string | null}},
    data: any
  ): number | null {
    const rawHeader =
      response.headers.get('x-litellm-response-cost') ??
      response.headers.get('X-LiteLLM-Response-Cost');
    if (rawHeader !== null && rawHeader.trim() !== '') {
      const parsed = Number(rawHeader.trim());
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Number(parsed.toFixed(6));
      }
    }
    const hiddenCost = data?._hidden_params?.response_cost ?? data?.response_cost;
    if (typeof hiddenCost === 'number' && Number.isFinite(hiddenCost) && hiddenCost >= 0) {
      return Number(hiddenCost.toFixed(6));
    }
    return null;
  }
}

export class LlamaFactoryModelProvider extends OpenAiCompatibleProvider {
  constructor(guardOptions: EndpointGuardOptions = {}) {
    super('llamafactory', 'LLaMA-Factory (Local Adapter)', null, false, guardOptions);
  }

  protected override resolveDefaultBaseUrl(): string {
    return (process.env.LLAMAFACTORY_API_URL || '').trim();
  }

  protected override resolveEffectiveApiKey(apiKey?: string | null): string | null {
    return apiKey?.trim() || process.env.LLAMAFACTORY_API_TOKEN?.trim() || null;
  }

  override validateConfig(config: {modelName: string; endpointUrl?: string | null; apiKey?: string | null}) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Adapter/model name is required.'};
    const base = (config.endpointUrl || this.resolveDefaultBaseUrl()).trim();
    if (!base) {
      return {valid: false, error: 'LLAMAFACTORY_API_URL or an endpoint URL is required for LLaMA-Factory.'};
    }
    return {valid: true};
  }
}

// ── 5. Universal Custom HTTP Endpoint Adapter (POST-only, template-driven) ────

const FORBIDDEN_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_HEADER_NAMES = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);

export function validateCustomHttpConfig(config: CustomHttpConfig | null | undefined): {
  valid: boolean;
  error?: string;
} {
  if (!config || typeof config !== 'object') {
    return {valid: false, error: 'Custom HTTP configuration (requestTemplate and responsePath) is required.'};
  }
  if (config.method !== undefined && config.method !== 'POST') {
    return {valid: false, error: 'Custom HTTP provider supports POST method only.'};
  }
  const template = typeof config.requestTemplate === 'string' ? config.requestTemplate.trim() : '';
  if (!template) {
    return {valid: false, error: 'requestTemplate is required for custom_http.'};
  }
  if (!template.includes('{{prompt}}')) {
    return {valid: false, error: 'requestTemplate must contain the {{prompt}} placeholder.'};
  }
  try {
    renderCustomHttpTemplate(template, 'test');
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'requestTemplate must produce valid JSON.',
    };
  }
  const responsePath = typeof config.responsePath === 'string' ? config.responsePath.trim() : '';
  if (!responsePath) {
    return {valid: false, error: 'responsePath is required for custom_http.'};
  }
  const segments = responsePath.split('.');
  if (segments.some((seg) => !seg.trim() || FORBIDDEN_PATH_KEYS.has(seg.trim()))) {
    return {valid: false, error: 'responsePath contains an invalid or disallowed segment.'};
  }
  if (config.headers !== undefined) {
    if (!config.headers || typeof config.headers !== 'object' || Array.isArray(config.headers)) {
      return {valid: false, error: 'headers must be a key/value object of strings.'};
    }
    for (const [k, v] of Object.entries(config.headers)) {
      if (!k.trim() || typeof v !== 'string') {
        return {valid: false, error: 'All custom HTTP header names and values must be strings.'};
      }
      if (FORBIDDEN_HEADER_NAMES.has(k.trim().toLowerCase())) {
        return {valid: false, error: `Header "${k}" is not allowed in custom HTTP configuration.`};
      }
    }
  }
  if (config.authType !== undefined) {
    if (config.authType !== 'none' && config.authType !== 'bearer' && config.authType !== 'custom_header') {
      return {valid: false, error: 'authType must be none, bearer, or custom_header.'};
    }
    if (config.authType === 'custom_header') {
      const headerName = typeof config.authHeaderName === 'string' ? config.authHeaderName.trim() : '';
      if (!headerName || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(headerName)) {
        return {valid: false, error: 'authHeaderName must be a valid HTTP header name when authType is custom_header.'};
      }
      if (FORBIDDEN_HEADER_NAMES.has(headerName.toLowerCase())) {
        return {valid: false, error: `Header "${headerName}" is not allowed as authHeaderName.`};
      }
    }
  }
  return {valid: true};
}

/**
 * Safely renders a JSON request template containing `{{prompt}}` by JSON-escaping
 * the prompt string so quotes, backslashes, or newlines cannot break JSON syntax
 * or inject extra fields.
 */
export function renderCustomHttpTemplate(template: string, prompt: string): string {
  const escapedInner = JSON.stringify(prompt).slice(1, -1);
  const rendered = template.replace(/\{\{prompt\}\}/g, () => escapedInner);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rendered);
  } catch {
    throw new ModelGatewayError(
      'requestTemplate did not render to valid JSON. Wrap {{prompt}} in double quotes (e.g. {"prompt": "{{prompt}}"}).',
      400,
      'INVALID_REQUEST_TEMPLATE'
    );
  }
  return JSON.stringify(parsed);
}

export function extractByDotPath(data: unknown, dotPath: string): string {
  const parts = dotPath
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new ModelGatewayError('responsePath must not be empty.', 400, 'INVALID_RESPONSE_PATH');
  }
  let current: unknown = data;
  for (const part of parts) {
    if (FORBIDDEN_PATH_KEYS.has(part)) {
      throw new ModelGatewayError(
        `Disallowed segment "${part}" in responsePath.`,
        400,
        'INVALID_RESPONSE_PATH'
      );
    }
    if (current === null || current === undefined) {
      throw new ModelGatewayError(
        `Response path "${dotPath}" not found in provider response (missing "${part}").`,
        502,
        'RESPONSE_PATH_NOT_FOUND'
      );
    }
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new ModelGatewayError(
          `Response path "${dotPath}" not found in provider response (array index "${part}" out of bounds).`,
          502,
          'RESPONSE_PATH_NOT_FOUND'
        );
      }
      current = current[idx];
    } else if (typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, part)) {
        throw new ModelGatewayError(
          `Response path "${dotPath}" not found in provider response (missing key "${part}").`,
          502,
          'RESPONSE_PATH_NOT_FOUND'
        );
      }
      current = (current as Record<string, unknown>)[part];
    } else {
      throw new ModelGatewayError(
        `Response path "${dotPath}" could not traverse scalar value at "${part}".`,
        502,
        'RESPONSE_PATH_NOT_FOUND'
      );
    }
  }
  if (current === null || current === undefined) {
    throw new ModelGatewayError(
      `Response path "${dotPath}" resolved to null or undefined.`,
      502,
      'RESPONSE_PATH_NOT_FOUND'
    );
  }
  if (typeof current === 'string') return current;
  if (typeof current === 'number' || typeof current === 'boolean') return String(current);
  throw new ModelGatewayError(
    `Response path "${dotPath}" must resolve to text, number, or boolean.`,
    502,
    'RESPONSE_PATH_NOT_TEXT'
  );
}

function messagesToPrompt(messages: ChatMessage[]): string {
  if (messages.length === 1 && messages[0]?.role === 'user') {
    return messages[0].content;
  }
  return messages.map((m) => (m.role === 'user' ? m.content : `${m.role}: ${m.content}`)).join('\n\n');
}

export class CustomHttpProvider implements ModelProvider {
  readonly id: ProviderId = 'custom_http';
  readonly displayName = 'Custom HTTP Endpoint';
  private readonly guardOptions: EndpointGuardOptions;

  constructor(guardOptions: EndpointGuardOptions = {}) {
    this.guardOptions = guardOptions;
  }

  validateConfig(config: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    customHttp?: CustomHttpConfig | null;
  }) {
    if (!config.modelName?.trim()) return {valid: false, error: 'Model name is required.'};
    if (!config.endpointUrl?.trim()) return {valid: false, error: 'Endpoint URL is required.'};
    return validateCustomHttpConfig(config.customHttp);
  }

  async testConnection(request: {
    modelName: string;
    endpointUrl?: string | null;
    apiKey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
    customHttp?: CustomHttpConfig | null;
  }) {
    const start = performance.now();
    try {
      const res = await this.complete({
        modelName: request.modelName,
        endpointUrl: request.endpointUrl,
        apiKey: request.apiKey,
        messages: [{role: 'user', content: 'ping'}],
        timeoutMs: request.timeoutMs ?? 12_000,
        signal: request.signal,
        customHttp: request.customHttp,
      });
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        preview: res.content.slice(0, 160),
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: sanitizeSecretFromMessage(err instanceof Error ? err.message : 'Connection failed.', [
          request.apiKey,
        ]),
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const validation = validateCustomHttpConfig(request.customHttp);
    if (!validation.valid) {
      throw new ModelGatewayError(validation.error || 'Invalid custom HTTP config.', 400, 'INVALID_CUSTOM_HTTP_CONFIG');
    }
    const cfg = request.customHttp!;
    const endpointUrl = (request.endpointUrl || '').trim();
    if (!endpointUrl) {
      throw new ModelGatewayError('Endpoint URL is required for custom_http.', 400, 'MISSING_ENDPOINT_URL');
    }

    const prompt = messagesToPrompt(request.messages);
    const body = renderCustomHttpTemplate(cfg.requestTemplate, prompt);

    const headers: Record<string, string> = {};
    if (cfg.headers) {
      for (const [k, v] of Object.entries(cfg.headers)) {
        const lower = k.trim().toLowerCase();
        if (lower && !FORBIDDEN_HEADER_NAMES.has(lower)) {
          headers[lower] = v;
        }
      }
    }
    headers['content-type'] = 'application/json';
    const authType = cfg.authType ?? 'bearer';
    if (request.apiKey?.trim() && authType !== 'none') {
      if (authType === 'custom_header' && cfg.authHeaderName?.trim()) {
        headers[cfg.authHeaderName.trim().toLowerCase()] = request.apiKey.trim();
      } else {
        headers.authorization = `Bearer ${request.apiKey.trim()}`;
      }
    }

    const {response, cleanup} = await safeProviderFetch({
      provider: 'custom_http',
      url: endpointUrl,
      method: 'POST',
      headers,
      body,
      timeoutMs: request.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      signal: request.signal,
      guardOptions: this.guardOptions,
    });

    try {
      const text = await readBoundedText(
        response.body as ReadableStream<Uint8Array> | null,
        request.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
      );
      if (!response.ok) {
        throw toSafeProviderHttpError(response.status, text, request.apiKey);
      }
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ModelGatewayError(
          'Custom HTTP endpoint did not return valid JSON.',
          502,
          'INVALID_PROVIDER_JSON'
        );
      }
      const content = extractByDotPath(data, cfg.responsePath.trim());
      const rawUsage = (data as any)?.usage;
      const inTokens =
        typeof rawUsage?.input_tokens === 'number' && Number.isFinite(rawUsage.input_tokens)
          ? rawUsage.input_tokens
          : typeof rawUsage?.prompt_tokens === 'number' && Number.isFinite(rawUsage.prompt_tokens)
            ? rawUsage.prompt_tokens
            : null;
      const outTokens =
        typeof rawUsage?.output_tokens === 'number' && Number.isFinite(rawUsage.output_tokens)
          ? rawUsage.output_tokens
          : typeof rawUsage?.completion_tokens === 'number' && Number.isFinite(rawUsage.completion_tokens)
            ? rawUsage.completion_tokens
            : null;
      return {
        provider: 'custom_http',
        modelName: request.modelName,
        content,
        finishReason: 'stop',
        usage: {inputTokens: inTokens, outputTokens: outTokens},
        latencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: null,
      };
    } finally {
      cleanup();
    }
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const res = await this.complete(request);
    if (res.content) {
      yield {type: 'delta', text: res.content};
    }
    yield {type: 'done', finishReason: res.finishReason ?? 'stop'};
  }
}

class LocalLoraModelProvider implements ModelProvider {
  readonly id: ProviderId = 'local_lora';
  readonly displayName = 'Local LoRA (Python Sidecar)';
  private readonly client: PythonServiceClient;

  constructor(client: PythonServiceClient = pythonServiceClient) {
    this.client = client;
  }

  validateConfig(config: {modelName: string}): {valid: boolean; error?: string} {
    if (!config.modelName || !config.modelName.trim()) {
      return {valid: false, error: 'LoRA job ID / adapter identifier is required.'};
    }
    return {valid: true};
  }

  async testConnection(): Promise<{ok: boolean; latencyMs: number; error?: string; preview?: string}> {
    const start = performance.now();
    try {
      const caps = await this.client.getTrainingCapabilities(4000);
      return {
        ok: true,
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
        preview: caps.note,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
        error: err instanceof Error ? err.message : 'Local LoRA sidecar unreachable.',
      };
    }
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    const start = performance.now();
    const prompt = request.messages
      .map((m) => `${m.role === 'system' ? 'System' : m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
      .join('\n');
    try {
      const res = await this.client.inferLoraAdapter({
        jobId: request.modelName.trim(),
        prompt,
        maxNewTokens: request.maxOutputTokens ?? 256,
        temperature: request.temperature ?? 0.2,
        timeoutMs: request.timeoutMs ?? 60_000,
      });
      return {
        provider: 'local_lora',
        modelName: request.modelName,
        content: res.content,
        finishReason: 'stop',
        usage: {
          inputTokens: res.input_tokens ?? null,
          outputTokens: res.output_tokens ?? null,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
        estimatedCostUsd: 0,
        costSource: 'unknown',
      };
    } catch (err) {
      throw new ModelGatewayError(
        err instanceof Error ? err.message : 'Local LoRA inference failed.',
        502,
        'LOCAL_LORA_INFER_FAILED'
      );
    }
  }

  async *stream(request: ModelCompletionRequest): AsyncGenerator<ModelStreamChunk, void, unknown> {
    const res = await this.complete(request);
    if (res.content) {
      yield {type: 'delta', text: res.content};
    }
    yield {type: 'usage', usage: res.usage};
    yield {type: 'done', finishReason: res.finishReason ?? 'stop'};
  }
}

export function createProviderRegistry(
  guardOptions: EndpointGuardOptions = {},
  options?: {pythonClient?: PythonServiceClient}
): Map<ProviderId, ModelProvider> {
  const map = new Map<ProviderId, ModelProvider>();
  map.set(
    'openai',
    new OpenAiCompatibleProvider('openai', 'OpenAI', 'https://api.openai.com/v1', true, guardOptions)
  );
  map.set('anthropic', new AnthropicProvider(guardOptions));
  map.set('gemini', new GeminiProvider(guardOptions));
  map.set(
    'openai_compatible',
    new OpenAiCompatibleProvider('openai_compatible', 'OpenAI-Compatible', null, false, guardOptions)
  );
  map.set('ollama', new OllamaProvider(guardOptions));
  map.set('litellm', new LiteLlmProvider(guardOptions));
  map.set('llamafactory', new LlamaFactoryModelProvider(guardOptions));
  map.set('local_lora', new LocalLoraModelProvider(options?.pythonClient));
  map.set('custom_http', new CustomHttpProvider(guardOptions));
  return map;
}
