import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Radar,
  Server,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

export type WizardProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openai_compatible'
  | 'ollama'
  | 'litellm'
  | 'llamafactory'
  | 'custom_http';

export interface WizardProviderDescriptor {
  id: WizardProviderId;
  displayName: string;
  implemented: boolean;
  enabled?: boolean;
  disabledReason?: string | null;
  requiresApiKey: boolean;
  requiresEndpointUrl: boolean;
  defaultEndpointUrl: string | null;
  authHeaderType: string;
  supportsStreaming: boolean;
  supportsToolCalling: boolean | 'unknown';
  suggestedModels: string[];
  notes: string;
}

interface DiscoveredModelEntry {
  id: string;
  sizeBytes?: number;
  modifiedAt?: string;
}

interface DiscoveredModelServer {
  slug?: string;
  providerId: 'ollama' | 'openai_compatible' | 'llamafactory' | 'litellm';
  displayName: string;
  endpointUrl: string;
  reachable: boolean;
  models: DiscoveredModelEntry[];
  suggestedAuth: 'none' | 'bearer' | 'optional_bearer';
  notes?: string;
}

interface DiscoveryResponse {
  servers: DiscoveredModelServer[];
  discoveryEnabled: boolean;
  reason?: string;
  hint?: string;
}

interface TestResult {
  ok: boolean;
  latencyMs: number;
  preview?: string;
  error?: string;
}

interface ModelConnectionWizardProps {
  providers: WizardProviderDescriptor[];
  localEndpointsAllowed: boolean;
  onCancel: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

type CustomAuthType = 'none' | 'bearer' | 'custom_header';

const DEFAULT_CUSTOM_TEMPLATE = '{"prompt": "{{prompt}}"}';
const DEFAULT_CUSTOM_RESPONSE_PATH = 'response';
const OPENAI_SHIM_TEMPLATE =
  '{"model": "local-model", "messages": [{"role": "user", "content": "{{prompt}}"}]}';
const OPENAI_SHIM_RESPONSE_PATH = 'choices.0.message.content';

export function ModelConnectionWizard({
  providers,
  localEndpointsAllowed,
  onCancel,
  onSaved,
}: ModelConnectionWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1 — discovery & provider picker state
  const [scanning, setScanning] = useState(false);
  const [showManualProviders, setShowManualProviders] = useState(false);
  const [discoveryState, setDiscoveryState] = useState<DiscoveryResponse | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [selectedDiscovered, setSelectedDiscovered] = useState<DiscoveredModelServer | null>(null);

  // Step 2 — config state
  const [provider, setProvider] = useState<WizardProviderId>('openai_compatible');
  const [modelName, setModelName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [requestTemplate, setRequestTemplate] = useState(DEFAULT_CUSTOM_TEMPLATE);
  const [responsePath, setResponsePath] = useState(DEFAULT_CUSTOM_RESPONSE_PATH);
  const [customAuthType, setCustomAuthType] = useState<CustomAuthType>('bearer');
  const [customAuthHeaderName, setCustomAuthHeaderName] = useState('X-API-Key');
  const [customHeadersText, setCustomHeadersText] = useState('');
  const [inputPrice, setInputPrice] = useState('');
  const [outputPrice, setOutputPrice] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Step 3 — register + test state
  const [saving, setSaving] = useState(false);
  const [createdModelId, setCreatedModelId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const selectedProviderMeta = providers.find((p) => p.id === provider);
  const discoveredModels = selectedDiscovered?.models ?? [];

  const handleScanLocal = async () => {
    setScanning(true);
    setDiscoveryError(null);
    try {
      const res = await apiRequest<DiscoveryResponse>('/api/model-intelligence/models/discover');
      setDiscoveryState(res);
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : 'Unable to scan for local model servers.'
      );
    } finally {
      setScanning(false);
    }
  };

  const handleChooseDiscovered = (server: DiscoveredModelServer) => {
    setSelectedDiscovered(server);
    setProvider(server.providerId);
    setEndpointUrl(server.endpointUrl);
    setModelName(server.models[0]?.id ?? '');
    setDisplayName(
      server.models[0]?.id
        ? `${server.displayName} (${server.models[0].id})`
        : server.displayName
    );
    setFormError(null);
    setStep(2);
  };

  const handleChooseManual = (nextProvider: WizardProviderId) => {
    const meta = providers.find((p) => p.id === nextProvider);
    setSelectedDiscovered(null);
    setProvider(nextProvider);
    setEndpointUrl(meta?.defaultEndpointUrl ?? '');
    setModelName(meta?.suggestedModels[0] ?? '');
    setDisplayName('');
    setFormError(null);
    if (nextProvider === 'custom_http') {
      setRequestTemplate(DEFAULT_CUSTOM_TEMPLATE);
      setResponsePath(DEFAULT_CUSTOM_RESPONSE_PATH);
      setCustomAuthType('bearer');
      setCustomAuthHeaderName('X-API-Key');
      setCustomHeadersText('');
    }
    setStep(2);
  };

  const handleProceedToTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    let parsedHeaders: Record<string, string> | undefined;
    if (provider === 'custom_http') {
      if (!requestTemplate.includes('{{prompt}}')) {
        setFormError('Request template must include the {{prompt}} placeholder.');
        return;
      }
      if (!responsePath.trim()) {
        setFormError('Response path is required (for example: response or output.text).');
        return;
      }
      if (customAuthType === 'custom_header' && !customAuthHeaderName.trim()) {
        setFormError('Custom auth header name is required (for example: X-API-Key).');
        return;
      }
      if (customHeadersText.trim()) {
        try {
          const obj = JSON.parse(customHeadersText);
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
            setFormError('Custom headers must be a JSON object of string values.');
            return;
          }
          parsedHeaders = obj as Record<string, string>;
        } catch {
          setFormError('Custom headers must be valid JSON.');
          return;
        }
      }
    }

    setStep(3);
    setSaving(true);
    setTestResult(null);
    setCreatedModelId(null);

    try {
      const pricingPayload =
        inputPrice.trim() || outputPrice.trim()
          ? {
              inputCostPer1MTokensUsd: inputPrice.trim() ? Number(inputPrice) : null,
              outputCostPer1MTokensUsd: outputPrice.trim() ? Number(outputPrice) : null,
              currency: 'USD',
              source: 'customer_configured',
            }
          : undefined;

      const effectiveApiKey =
        provider === 'custom_http' && customAuthType === 'none'
          ? null
          : apiKey.trim() || null;

      const createRes = await apiRequest<{ model: { modelId: string } }>(
        '/api/model-intelligence/models',
        {
          method: 'POST',
          body: {
            provider,
            modelName: modelName.trim(),
            displayName: displayName.trim() || modelName.trim(),
            endpointUrl: endpointUrl.trim() || null,
            apiKey: effectiveApiKey,
            isDefault,
            pricing: pricingPayload,
            ...(provider === 'custom_http'
              ? {
                  customHttp: {
                    requestTemplate: requestTemplate.trim(),
                    responsePath: responsePath.trim(),
                    authType: customAuthType,
                    ...(customAuthType === 'custom_header'
                      ? { authHeaderName: customAuthHeaderName.trim() }
                      : {}),
                    headers: parsedHeaders,
                    method: 'POST',
                  },
                }
              : {}),
          },
        }
      );

      const newModelId = createRes.model.modelId;
      setCreatedModelId(newModelId);

      const res = await apiRequest<TestResult>(
        `/api/model-intelligence/models/${newModelId}/test`,
        { method: 'POST' }
      );
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Unable to connect and test this model.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRetryTest = async () => {
    if (!createdModelId) return;
    setSaving(true);
    setTestResult(null);
    try {
      const res = await apiRequest<TestResult>(
        `/api/model-intelligence/models/${createdModelId}/test`,
        { method: 'POST' }
      );
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Connectivity test failed.',
      });
    } finally {
      setSaving(false);
    }
  };

  const reachableServers = discoveryState?.servers.filter((s) => s.reachable) ?? [];

  return (
    <div className="min-w-0 space-y-4 rounded-none border border-oz-ink bg-oz-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Connect a model</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Step {step} of 3 —{' '}
            {step === 1
              ? 'How is your model hosted?'
              : step === 2
                ? 'Configure connection'
                : 'Test & save'}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-8 items-center px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          Cancel
        </button>
      </div>

      {/* Step 1: Hosting selection */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <button
              type="button"
              onClick={() => void handleScanLocal()}
              className="flex min-w-0 cursor-pointer flex-col items-start rounded-none border border-oz-ink bg-oz-mist p-4 text-left transition-colors hover:border-oz-indigo hover:bg-oz-stone"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <Radar className="size-4 shrink-0 text-emerald-700" />
                <span className="rounded-none border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                  Local
                </span>
              </div>
              <span className="mt-3 text-sm font-semibold text-oz-ink">
                Scan for local models
              </span>
              <span className="mt-1 text-xs text-oz-muted">
                Auto-detect on this network (Ollama, LM Studio, vLLM, llama.cpp, LLaMA-Factory).
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleChooseManual('openai_compatible')}
              className="flex min-w-0 cursor-pointer flex-col items-start rounded-none border border-oz-ink bg-oz-mist p-4 text-left transition-colors hover:border-oz-indigo hover:bg-oz-stone"
            >
              <Server className="size-4 shrink-0 text-sky-700" />
              <span className="mt-3 text-sm font-semibold text-oz-ink">
                OpenAI-compatible endpoint
              </span>
              <span className="mt-1 text-xs text-oz-muted">
                Connect any /v1/chat/completions server with an optional API key.
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleChooseManual('custom_http')}
              className="flex min-w-0 cursor-pointer flex-col items-start rounded-none border border-oz-ink bg-oz-mist p-4 text-left transition-colors hover:border-oz-indigo hover:bg-oz-stone"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <Wrench className="size-4 shrink-0 text-oz-indigo" />
                <span className="rounded-none border border-violet-300 bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-800">
                  Universal
                </span>
              </div>
              <span className="mt-3 text-sm font-semibold text-oz-ink">
                Custom HTTP endpoint
              </span>
              <span className="mt-1 text-xs text-oz-muted">
                Map any HTTP model API using a JSON template and response path.
              </span>
            </button>
          </div>

          {scanning && (
            <div className="flex items-center gap-2 rounded-none border border-border bg-background px-3.5 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
              <span>Scanning local model servers...</span>
            </div>
          )}

          {discoveryError && (
            <div className="flex items-center gap-2 rounded-none border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              <span className="min-w-0 break-words">{discoveryError}</span>
            </div>
          )}

          {discoveryState && !discoveryState.discoveryEnabled && (
            <div className="flex items-start gap-2.5 rounded-none border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <div className="min-w-0 space-y-1">
                <p>
                  Auto-discovery requires OriginZero to run on the same network as your model server. Use manual setup below.
                </p>
                {discoveryState.hint && (
                  <p className="text-[11px] text-amber-900/80">{discoveryState.hint}</p>
                )}
              </div>
            </div>
          )}

          {discoveryState && discoveryState.discoveryEnabled && (
            <div className="space-y-2 rounded-none border border-oz-ink bg-oz-stone p-3.5">
              <div className="text-xs font-semibold text-oz-ink">
                {reachableServers.length > 0
                  ? `Found ${reachableServers.length} local model server${reachableServers.length === 1 ? '' : 's'}`
                  : 'No local model servers responded'}
              </div>
              {reachableServers.length === 0 ? (
                <p className="text-xs text-oz-muted">
                  Make sure Ollama, LM Studio, vLLM, llama.cpp, or LLaMA-Factory is running locally, or configure manually below.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {reachableServers.map((srv) => (
                    <button
                      key={`${srv.providerId}:${srv.endpointUrl}`}
                      type="button"
                      onClick={() => handleChooseDiscovered(srv)}
                      className="flex min-w-0 cursor-pointer flex-col items-start rounded-none border border-emerald-300 bg-emerald-50 p-3 text-left transition-colors hover:bg-emerald-100/70"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-oz-ink">
                          {srv.displayName}
                        </span>
                        <span className="shrink-0 rounded-none border border-emerald-300 bg-oz-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                          Detected · <span className="tabular-nums">{srv.models.length}</span>{' '}
                          {srv.models.length === 1 ? 'model' : 'models'}
                        </span>
                      </div>
                      <span className="mt-1 w-full truncate font-mono text-[11px] text-oz-muted">
                        {srv.endpointUrl}
                      </span>
                      <div className="mt-2 flex w-full items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-[11px] text-oz-muted">
                          {srv.models.length > 0
                            ? `Models: ${srv.models.map((m) => m.id).join(', ')}`
                            : srv.notes || 'No models pulled yet'}
                        </span>
                        <span className="shrink-0 rounded-none bg-oz-ink px-2 py-0.5 text-[11px] font-semibold text-oz-lime">
                          Connect
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Direct shortcut & full manual provider picker */}
          <div className="space-y-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center gap-2">
                <span>Cloud providers:</span>
                {providers
                  .filter((p) => p.id === 'openai' || p.id === 'anthropic' || p.id === 'gemini')
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleChooseManual(p.id)}
                      className="rounded-none border border-border bg-background px-2.5 py-1.5 text-xs text-foreground hover:bg-muted/60"
                    >
                      {p.displayName}
                    </button>
                  ))}
              </div>
              <button
                type="button"
                onClick={() => setShowManualProviders((v) => !v)}
                className="rounded-none border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted/60"
              >
                {showManualProviders ? 'Hide all providers' : 'Configure manually'}
              </button>
            </div>

            {showManualProviders && (
              <div data-testid="manual-provider-picker" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {providers.map((p) => {
                  const isDisabled = p.enabled === false;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleChooseManual(p.id)}
                      className={cn(
                        'flex min-w-0 flex-col items-start rounded-none border border-border bg-background p-3 text-left transition-colors',
                        isDisabled
                          ? 'cursor-not-allowed opacity-55'
                          : 'hover:border-primary/50 hover:bg-muted/40'
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-foreground">
                          {p.displayName}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {p.authHeaderType}
                        </span>
                      </div>
                      <span className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                        {isDisabled && p.disabledReason ? p.disabledReason : p.notes}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Step 2: Configure */}
      {step === 2 && (
        <form onSubmit={(e) => void handleProceedToTest(e)} className="space-y-4">
          {formError && (
            <div className="flex items-center gap-2 rounded-none border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              <span className="min-w-0 break-words">{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-foreground">
              {selectedDiscovered?.displayName || selectedProviderMeta?.displayName || provider}
            </span>
            {selectedDiscovered && (
              <span className="rounded-none border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                Detected
              </span>
            )}
            {provider === 'custom_http' && (
              <span className="rounded-none border border-violet-300 bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-800">
                Universal
              </span>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {discoveredModels.length > 0 ? (
              <label className="space-y-1.5 text-xs">
                <span className="text-muted-foreground">Model</span>
                <select
                  value={modelName}
                  onChange={(e) => {
                    const nextModel = e.target.value;
                    setModelName(nextModel);
                    if (selectedDiscovered) {
                      setDisplayName(`${selectedDiscovered.displayName} (${nextModel})`);
                    }
                  }}
                  aria-label="Discovered model"
                  className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                >
                  {discoveredModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="space-y-1.5 text-xs">
                <span className="text-muted-foreground">Model identifier</span>
                <input
                  type="text"
                  required
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder={selectedProviderMeta?.suggestedModels[0] || 'my-model'}
                  className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
            )}

            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Display label</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Local Assistant"
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
              />
            </label>

            <label className="space-y-1.5 text-xs md:col-span-2">
              <span className="text-muted-foreground">
                Endpoint URL{' '}
                {selectedProviderMeta?.requiresEndpointUrl ? '(required)' : '(optional override)'}
              </span>
              <input
                type="url"
                required={Boolean(selectedProviderMeta?.requiresEndpointUrl)}
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder={
                  provider === 'custom_http'
                    ? 'https://your-model.example.com/predict'
                    : selectedProviderMeta?.defaultEndpointUrl || 'https://api.example.com/v1'
                }
                className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>

            {provider === 'custom_http' && (
              <>
                <label className="space-y-1.5 text-xs">
                  <span className="text-muted-foreground">Authentication header</span>
                  <select
                    aria-label="Authentication header"
                    value={customAuthType}
                    onChange={(e) => setCustomAuthType(e.target.value as CustomAuthType)}
                    className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
                  >
                    <option value="bearer">Bearer (Authorization: Bearer ...)</option>
                    <option value="custom_header">Custom header name</option>
                    <option value="none">None (no auth header)</option>
                  </select>
                </label>

                {customAuthType === 'custom_header' ? (
                  <label className="space-y-1.5 text-xs">
                    <span className="text-muted-foreground">Custom auth header name</span>
                    <input
                      type="text"
                      required
                      value={customAuthHeaderName}
                      onChange={(e) => setCustomAuthHeaderName(e.target.value)}
                      placeholder="X-API-Key"
                      className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </label>
                ) : (
                  <div className="hidden md:block" />
                )}
              </>
            )}

            {(provider !== 'custom_http' || customAuthType !== 'none') && (
              <label className="space-y-1.5 text-xs md:col-span-2">
                <span className="text-muted-foreground">
                  API Key{' '}
                  {selectedProviderMeta?.requiresApiKey
                    ? '(encrypted with AES-256-GCM)'
                    : '(optional)'}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required={Boolean(selectedProviderMeta?.requiresApiKey)}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Stored encrypted; never shown again after saving"
                  className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
            )}

            {provider === 'custom_http' && (
              <>
                <div className="space-y-1.5 text-xs md:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      Request template (JSON with {'{{prompt}}'})
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRequestTemplate(DEFAULT_CUSTOM_TEMPLATE);
                          setResponsePath(DEFAULT_CUSTOM_RESPONSE_PATH);
                        }}
                        className="rounded-none border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Simple prompt
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRequestTemplate(OPENAI_SHIM_TEMPLATE);
                          setResponsePath(OPENAI_SHIM_RESPONSE_PATH);
                        }}
                        className="rounded-none border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        OpenAI chat preset
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={requestTemplate}
                    onChange={(e) => setRequestTemplate(e.target.value)}
                    className="w-full rounded-none border border-border bg-background p-2.5 font-mono text-xs text-foreground"
                  />
                </div>

                <label className="space-y-1.5 text-xs">
                  <span className="text-muted-foreground">Response path (dot-notation)</span>
                  <input
                    type="text"
                    required
                    value={responsePath}
                    onChange={(e) => setResponsePath(e.target.value)}
                    placeholder="output.text"
                    className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="text-muted-foreground">Optional headers (JSON object)</span>
                  <input
                    type="text"
                    value={customHeadersText}
                    onChange={(e) => setCustomHeadersText(e.target.value)}
                    placeholder='{"X-Custom": "value"}'
                    className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                  />
                </label>
              </>
            )}

            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Input price / 1M tokens USD (optional)</span>
              <input
                type="number"
                step="0.0001"
                min="0"
                value={inputPrice}
                onChange={(e) => setInputPrice(e.target.value)}
                placeholder="Leave blank if unknown"
                className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Output price / 1M tokens USD (optional)</span>
              <input
                type="number"
                step="0.0001"
                min="0"
                value={outputPrice}
                onChange={(e) => setOutputPrice(e.target.value)}
                placeholder="Leave blank if unknown"
                className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>
          </div>

          {!localEndpointsAllowed && (provider === 'ollama' || provider === 'custom_http') && (
            <p className="text-xs font-medium text-amber-800">
              Localhost addresses require ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true on the server.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60"
              >
                <ArrowLeft className="size-3.5" />
                Back
              </button>
              <label className="inline-flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded-none border-border accent-oz-indigo"
                />
                Set as default model
              </label>
            </div>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-2 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap hover:opacity-90"
            >
              <Sparkles className="size-3.5" />
              Test &amp; connect
            </button>
          </div>
        </form>
      )}

      {/* Step 3: Test & Save */}
      {step === 3 && (
        <div className="space-y-4">
          {saving ? (
            <div className="flex items-center gap-2.5 rounded-none border border-border bg-background p-4 text-xs text-muted-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
              <span>Saving connection and running live test...</span>
            </div>
          ) : testResult?.ok ? (
            <div className="space-y-2 rounded-none border border-emerald-300 bg-emerald-50 p-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-emerald-800">
                <CheckCircle2 className="size-4 shrink-0" />
                <span className="tabular-nums">Connection passed in {testResult.latencyMs} ms</span>
              </div>
              {testResult.preview && (
                <p className="break-words font-mono text-[11px] text-foreground">
                  Response preview: {testResult.preview}
                </p>
              )}
              {discoveredModels.length > 0 && (
                <p className="break-words text-[11px] text-muted-foreground">
                  Available models: {discoveredModels.map((m) => m.id).join(', ')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-none border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
              <div className="flex items-center gap-2 font-medium">
                <AlertCircle className="size-4 shrink-0" />
                <span>Connection test failed</span>
              </div>
              <p className="break-words text-foreground/90">{testResult?.error || 'Unknown error.'}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60 disabled:opacity-50"
            >
              <ArrowLeft className="size-3.5" />
              Back
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {createdModelId && !testResult?.ok && !saving && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleRetryTest()}
                    className="inline-flex h-9 items-center rounded-none border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60"
                  >
                    Retry test
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSaved('Model saved (connection test did not pass yet).')}
                    className="inline-flex h-9 cursor-pointer items-center rounded-none border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    Save anyway
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={saving || !testResult?.ok}
                onClick={() => void onSaved(`Model connected and verified in ${testResult?.latencyMs ?? 0} ms.`)}
                className={cn(
                  'inline-flex h-9 items-center rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap disabled:opacity-50'
                )}
              >
                Finish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
