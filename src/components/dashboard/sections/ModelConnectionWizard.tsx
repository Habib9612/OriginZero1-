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

const DEFAULT_CUSTOM_TEMPLATE = '{"prompt": "{{prompt}}"}';
const DEFAULT_CUSTOM_RESPONSE_PATH = 'response';

export function ModelConnectionWizard({
  providers,
  localEndpointsAllowed,
  onCancel,
  onSaved,
}: ModelConnectionWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1 — discovery state
  const [scanning, setScanning] = useState(false);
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

      const createRes = await apiRequest<{ model: { modelId: string } }>(
        '/api/model-intelligence/models',
        {
          method: 'POST',
          body: {
            provider,
            modelName: modelName.trim(),
            displayName: displayName.trim() || modelName.trim(),
            endpointUrl: endpointUrl.trim() || null,
            apiKey: apiKey.trim() || null,
            isDefault,
            pricing: pricingPayload,
            ...(provider === 'custom_http'
              ? {
                  customHttp: {
                    requestTemplate: requestTemplate.trim(),
                    responsePath: responsePath.trim(),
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
    <div className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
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
          className="text-xs text-muted-foreground hover:text-foreground"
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
              className="flex flex-col items-start rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-primary/50 hover:bg-muted/40"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <Radar className="size-4 text-emerald-400" />
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  Detected
                </span>
              </div>
              <span className="mt-3 text-sm font-medium text-foreground">
                Auto-detect on this network
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                Check Ollama, LM Studio, vLLM, and llama.cpp on localhost.
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleChooseManual('openai_compatible')}
              className="flex flex-col items-start rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-primary/50 hover:bg-muted/40"
            >
              <Server className="size-4 text-sky-400" />
              <span className="mt-3 text-sm font-medium text-foreground">
                OpenAI-compatible endpoint
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                Connect any /v1/chat/completions server with an optional API key.
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleChooseManual('custom_http')}
              className="flex flex-col items-start rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-primary/50 hover:bg-muted/40"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <Wrench className="size-4 text-violet-400" />
                <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                  Universal
                </span>
              </div>
              <span className="mt-3 text-sm font-medium text-foreground">
                Custom HTTP endpoint
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                Map any HTTP model API using a JSON template and response path.
              </span>
            </button>
          </div>

          {scanning && (
            <div className="flex items-center gap-2 rounded-md border border-border bg-background px-3.5 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>Scanning local model servers...</span>
            </div>
          )}

          {discoveryError && (
            <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              <span>{discoveryError}</span>
            </div>
          )}

          {discoveryState && !discoveryState.discoveryEnabled && (
            <div className="flex items-start gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-200">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <span>
                Auto-discovery requires OriginZero to run on the same network as your model server. Use manual setup below.
              </span>
            </div>
          )}

          {discoveryState && discoveryState.discoveryEnabled && (
            <div className="space-y-2 rounded-md border border-border bg-background p-3.5">
              <div className="text-xs font-medium text-foreground">
                {reachableServers.length > 0
                  ? `Found ${reachableServers.length} local model server${reachableServers.length === 1 ? '' : 's'}`
                  : 'No local model servers responded'}
              </div>
              {reachableServers.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Make sure Ollama, LM Studio, vLLM, or llama.cpp is running locally, or choose manual setup above.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {reachableServers.map((srv) => (
                    <button
                      key={`${srv.providerId}:${srv.endpointUrl}`}
                      type="button"
                      onClick={() => handleChooseDiscovered(srv)}
                      className="flex flex-col items-start rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-left transition-colors hover:bg-emerald-500/10"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {srv.displayName}
                        </span>
                        <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          Detected
                        </span>
                      </div>
                      <span className="mt-1 font-mono text-[11px] text-muted-foreground">
                        {srv.endpointUrl}
                      </span>
                      <span className="mt-1.5 text-[11px] text-muted-foreground">
                        {srv.models.length > 0
                          ? `Models: ${srv.models.map((m) => m.id).join(', ')}`
                          : srv.notes || 'No models pulled yet'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Direct shortcut for cloud providers */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span>Or connect a cloud provider:</span>
            {providers
              .filter((p) => p.id === 'openai' || p.id === 'anthropic' || p.id === 'gemini')
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleChooseManual(p.id)}
                  className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground hover:bg-muted/60"
                >
                  {p.displayName}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Step 2: Configure */}
      {step === 2 && (
        <form onSubmit={(e) => void handleProceedToTest(e)} className="space-y-4">
          {formError && (
            <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-foreground">
              {selectedDiscovered?.displayName || selectedProviderMeta?.displayName || provider}
            </span>
            {selectedDiscovered && (
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                Detected
              </span>
            )}
            {provider === 'custom_http' && (
              <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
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
                  className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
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
                  className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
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
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground"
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
                className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>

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
                className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>

            {provider === 'custom_http' && (
              <>
                <label className="space-y-1.5 text-xs md:col-span-2">
                  <span className="text-muted-foreground">
                    Request template (JSON with {'{{prompt}}'})
                  </span>
                  <textarea
                    rows={3}
                    required
                    value={requestTemplate}
                    onChange={(e) => setRequestTemplate(e.target.value)}
                    className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="text-muted-foreground">Response path (dot-notation)</span>
                  <input
                    type="text"
                    required
                    value={responsePath}
                    onChange={(e) => setResponsePath(e.target.value)}
                    placeholder="output.text"
                    className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="text-muted-foreground">Optional headers (JSON object)</span>
                  <input
                    type="text"
                    value={customHeadersText}
                    onChange={(e) => setCustomHeadersText(e.target.value)}
                    placeholder='{"X-Custom": "value"}'
                    className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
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
                className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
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
                className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>
          </div>

          {!localEndpointsAllowed && (provider === 'ollama' || provider === 'custom_http') && (
            <p className="text-xs text-amber-300">
              Localhost addresses require ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true on the server.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60"
              >
                <ArrowLeft className="size-3.5" />
                Back
              </button>
              <label className="inline-flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded border-border"
                />
                Set as default model
              </label>
            </div>
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap hover:opacity-90"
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
            <div className="flex items-center gap-2.5 rounded-md border border-border bg-background p-4 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>Saving connection and running live test...</span>
            </div>
          ) : testResult?.ok ? (
            <div className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
              <div className="flex items-center gap-2 font-medium text-emerald-300">
                <CheckCircle2 className="size-4 shrink-0" />
                <span>Connection passed in {testResult.latencyMs} ms</span>
              </div>
              {testResult.preview && (
                <p className="font-mono text-[11px] text-foreground">
                  Response preview: {testResult.preview}
                </p>
              )}
              {discoveredModels.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Available models: {discoveredModels.map((m) => m.id).join(', ')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
              <div className="flex items-center gap-2 font-medium">
                <AlertCircle className="size-4 shrink-0" />
                <span>Connection test failed</span>
              </div>
              <p className="text-foreground/90">{testResult?.error || 'Unknown error.'}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60 disabled:opacity-50"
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
                    className="inline-flex h-9 items-center rounded-md border border-border bg-background px-3 text-xs text-foreground hover:bg-muted/60"
                  >
                    Retry test
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSaved('Model saved (connection test did not pass yet).')}
                    className="inline-flex h-9 items-center rounded-md border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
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
                  'inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap disabled:opacity-50'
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
