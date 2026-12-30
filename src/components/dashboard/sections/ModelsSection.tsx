import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import {
  ModelConnectionWizard,
  type WizardProviderId,
} from '@/src/components/dashboard/sections/ModelConnectionWizard';
import { ConnectAsAgentPanel } from '@/src/components/dashboard/sections/ConnectAsAgentPanel';

type ProviderId = WizardProviderId;

interface ProviderDescriptor {
  id: ProviderId;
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

interface ModelConfig {
  modelId: string;
  provider: ProviderId;
  modelName: string;
  displayName: string;
  endpointUrl: string | null;
  credentialId: string | null;
  credentialMaskedPreview: string | null;
  credentialStatus: 'active' | 'revoked' | 'none';
  isDefault: boolean;
  isEnabled: boolean;
  capabilities: {
    contextWindow: number | null;
    maxOutputTokens: number | null;
    supportsStreaming: boolean | 'unknown';
    supportsToolCalling: boolean | 'unknown';
    capabilityStatus: 'verified' | 'configurable' | 'unknown';
  };
  pricing: {
    inputCostPer1MTokensUsd: number | null;
    outputCostPer1MTokensUsd: number | null;
    source: 'customer_configured' | 'unknown';
  };
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
  configurationStatus: 'configured' | 'missing_credential' | 'credential_revoked' | 'disabled';
  updatedAt: string;
}

interface UsageByModelItem {
  modelId: string;
  provider: ProviderId;
  modelName: string;
  requests: number;
  actualCostUsd: number | null;
  estimatedCostUsd: number | null;
  avgActualCostPerRequestUsd: number | null;
  costSource: string | null;
}

interface UsageSummary {
  totalRequests: number;
  errorCount: number;
  totalInputTokens: number | null;
  totalOutputTokens: number | null;
  totalEstimatedCostUsd: number | null;
  totalActualCostUsd?: number | null;
  avgLatencyMs: number;
  byProvider: Array<{
    provider: ProviderId;
    requests: number;
    inputTokens: number | null;
    outputTokens: number | null;
    estimatedCostUsd: number | null;
    actualCostUsd?: number | null;
    errors: number;
  }>;
  byModel?: UsageByModelItem[];
}

function getProviderBadgeClass(provider: ProviderId): string {
  switch (provider) {
    case 'litellm':
      return 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300';
    case 'llamafactory':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'openai':
      return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
    case 'anthropic':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'gemini':
      return 'border-blue-500/30 bg-blue-500/10 text-blue-300';
    case 'custom_http':
      return 'border-violet-500/30 bg-violet-500/10 text-violet-300';
    default:
      return 'border-border bg-muted/50 text-muted-foreground';
  }
}

export function ModelsSection() {
  const [providers, setProviders] = useState<ProviderDescriptor[]>([]);
  const [encryptionConfigured, setEncryptionConfigured] = useState(true);
  const [localEndpointsAllowed, setLocalEndpointsAllowed] = useState(false);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);

  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [rotatingModelId, setRotatingModelId] = useState<string | null>(null);
  const [rotateKeyValue, setRotateKeyValue] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, modRes, usageRes] = await Promise.all([
        apiRequest<{
          encryptionConfigured: boolean;
          localEndpointsAllowed: boolean;
          providers: ProviderDescriptor[];
        }>('/api/model-intelligence/models/providers'),
        apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models'),
        apiRequest<UsageSummary>('/api/model-intelligence/models/usage').catch(() => null),
      ]);
      setProviders(catRes.providers ?? []);
      setEncryptionConfigured(catRes.encryptionConfigured);
      setLocalEndpointsAllowed(catRes.localEndpointsAllowed);
      setModels(modRes.models ?? []);
      if (usageRes) setUsage(usageRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load model connections.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleWizardSaved = async (message: string) => {
    setShowAdd(false);
    setNotice(message);
    await loadAll();
  };

  const handleTest = async (modelId: string) => {
    setBusyModelId(modelId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; latencyMs: number; error?: string }>(
        `/api/model-intelligence/models/${modelId}/test`,
        { method: 'POST' }
      );
      if (res.ok) {
        setNotice(`Connection test passed in ${res.latencyMs} ms.`);
      } else {
        setError(`Connection test failed: ${res.error || 'Provider rejected request.'}`);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connectivity test failed.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSetDefault = async (modelId: string) => {
    setBusyModelId(modelId);
    try {
      await apiRequest(`/api/model-intelligence/models/${modelId}`, {
        method: 'PATCH',
        body: { isDefault: true },
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update default model.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleToggleEnabled = async (model: ModelConfig) => {
    setBusyModelId(model.modelId);
    try {
      await apiRequest(`/api/model-intelligence/models/${model.modelId}`, {
        method: 'PATCH',
        body: { isEnabled: !model.isEnabled },
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update model state.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRotateKey = async (modelId: string) => {
    if (!rotateKeyValue.trim()) return;
    setBusyModelId(modelId);
    setError(null);
    try {
      await apiRequest(`/api/model-intelligence/models/${modelId}/rotate-credential`, {
        method: 'POST',
        body: { apiKey: rotateKeyValue.trim() },
      });
      setRotateKeyValue('');
      setRotatingModelId(null);
      setNotice('Credential rotated and re-encrypted.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rotate credential.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRevokeKey = async (modelId: string) => {
    setBusyModelId(modelId);
    setError(null);
    try {
      await apiRequest(`/api/model-intelligence/models/${modelId}/revoke-credential`, {
        method: 'POST',
      });
      setNotice('Stored credential revoked and wiped.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke credential.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setBusyModelId(modelId);
    setError(null);
    try {
      await apiRequest(`/api/model-intelligence/models/${modelId}`, {
        method: 'DELETE',
      });
      setNotice('Model connection removed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete model.');
    } finally {
      setBusyModelId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Models</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect your own AI providers with encrypted credentials. Swap models without rebuilding Knowledge Spaces or retrieval indexes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex h-9 items-center gap-2 rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground whitespace-nowrap hover:bg-muted/60"
          >
            <RefreshCw className="size-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex h-9 items-center gap-2 rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground whitespace-nowrap hover:opacity-90"
          >
            <Plus className="size-3.5" />
            Connect model
          </button>
        </div>
      </div>

      {!encryptionConfigured && (
        <div className="flex items-start gap-3 rounded-none border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-medium text-foreground">Encryption key not configured</p>
            <p className="mt-0.5 text-muted-foreground">
              Set <span className="font-mono text-foreground">ORIGINZERO_MODEL_ENCRYPTION_KEY</span> on the server before storing API credentials. Saving encrypted secrets fails closed until configured.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2.5 rounded-none border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2.5 rounded-none border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {showAdd && (
        <ModelConnectionWizard
          providers={providers}
          localEndpointsAllowed={localEndpointsAllowed}
          onCancel={() => setShowAdd(false)}
          onSaved={handleWizardSaved}
        />
      )}

      {/* Summary metrics */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-none border border-border bg-card p-4">
          <div className="text-xs text-muted-foreground">Configured models</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            {models.length}
          </div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="text-xs text-muted-foreground">Workspace requests</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            {usage?.totalRequests ?? 0}
          </div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="text-xs text-muted-foreground">Reported tokens</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            {usage && (usage.totalInputTokens !== null || usage.totalOutputTokens !== null)
              ? ((usage.totalInputTokens ?? 0) + (usage.totalOutputTokens ?? 0)).toLocaleString()
              : '—'}
          </div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="text-xs text-muted-foreground">
            {usage?.totalActualCostUsd !== null && usage?.totalActualCostUsd !== undefined
              ? 'Actual LiteLLM spend'
              : 'Configured cost est.'}
          </div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            {usage?.totalActualCostUsd !== null && usage?.totalActualCostUsd !== undefined
              ? `$${usage.totalActualCostUsd.toFixed(6)}`
              : usage?.totalEstimatedCostUsd !== null && usage?.totalEstimatedCostUsd !== undefined
                ? `$${usage.totalEstimatedCostUsd.toFixed(4)}`
                : '—'}
          </div>
        </div>
      </div>

      {/* Connected models table */}
      <div className="rounded-none border border-border bg-card">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">Connected models</h2>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">Loading models...</div>
        ) : models.length === 0 ? (
          <div className="p-8 text-center sm:p-10">
            <KeyRound className="mx-auto size-6 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium text-foreground">No models connected yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              No models connected yet — scan for local models or add an endpoint to get started.
            </p>
            {!showAdd && (
              <button
                type="button"
                onClick={() => setShowAdd(true)}
                className="mt-4 inline-flex h-9 items-center gap-2 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap hover:opacity-90"
              >
                <Plus className="size-3.5" />
                Connect a model
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {models.map((m) => {
              const modelUsage = usage?.byModel?.find((u) => u.modelId === m.modelId);
              return (
              <div key={m.modelId} className="space-y-3 p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-foreground">{m.displayName}</span>
                      <span
                        className={cn(
                          'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase',
                          getProviderBadgeClass(m.provider)
                        )}
                      >
                        {m.provider}
                      </span>
                      {m.provider === 'custom_http' && (
                        <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                          Universal
                        </span>
                      )}
                      {m.isDefault && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                          <Star className="size-3 fill-current" />
                          Default
                        </span>
                      )}
                      <span className="font-mono text-xs text-muted-foreground">
                        {m.modelName}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        Key:{' '}
                        <span className="font-mono text-foreground">
                          {m.credentialMaskedPreview ||
                            (m.provider === 'ollama' || m.provider === 'litellm' || m.provider === 'llamafactory'
                              ? 'Env / optional'
                              : 'None')}
                        </span>
                      </span>
                      <span>
                        Status:{' '}
                        <span
                          className={cn(
                            'font-medium',
                            m.configurationStatus === 'configured'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          )}
                        >
                          {m.configurationStatus.replace('_', ' ')}
                        </span>
                      </span>
                      <span>
                        Pricing:{' '}
                        {m.pricing.source === 'customer_configured'
                          ? `$${m.pricing.inputCostPer1MTokensUsd ?? '—'} in / $${m.pricing.outputCostPer1MTokensUsd ?? '—'} out`
                          : 'Unknown'}
                      </span>
                      {modelUsage && modelUsage.avgActualCostPerRequestUsd !== null && (
                        <span className="font-mono text-indigo-300">
                          LiteLLM cost/req: ${modelUsage.avgActualCostPerRequestUsd.toFixed(6)} (real)
                        </span>
                      )}
                      {modelUsage &&
                        modelUsage.avgActualCostPerRequestUsd === null &&
                        modelUsage.estimatedCostUsd !== null && (
                          <span className="font-mono text-muted-foreground">
                            Total est.: ${modelUsage.estimatedCostUsd.toFixed(4)} (modeled)
                          </span>
                        )}
                      {m.lastTestStatus && (
                        <span
                          className={
                            m.lastTestStatus === 'ok' ? 'text-emerald-400' : 'text-destructive'
                          }
                        >
                          Last test: {m.lastTestStatus}
                          {m.lastTestError ? ` (${m.lastTestError})` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyModelId === m.modelId}
                      onClick={() => void handleTest(m.modelId)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-none border border-border bg-background px-2.5 text-xs text-foreground whitespace-nowrap hover:bg-muted/60 disabled:opacity-50"
                    >
                      <Zap className="size-3" />
                      Test
                    </button>
                    {!m.isDefault && (
                      <button
                        type="button"
                        disabled={busyModelId === m.modelId}
                        onClick={() => void handleSetDefault(m.modelId)}
                        className="inline-flex h-8 items-center rounded-none border border-border bg-background px-2.5 text-xs text-foreground whitespace-nowrap hover:bg-muted/60 disabled:opacity-50"
                      >
                        Set default
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyModelId === m.modelId}
                      onClick={() =>
                        setRotatingModelId(rotatingModelId === m.modelId ? null : m.modelId)
                      }
                      className="inline-flex h-8 items-center rounded-none border border-border bg-background px-2.5 text-xs text-foreground whitespace-nowrap hover:bg-muted/60 disabled:opacity-50"
                    >
                      Rotate key
                    </button>
                    <button
                      type="button"
                      disabled={busyModelId === m.modelId}
                      onClick={() => void handleToggleEnabled(m)}
                      className="inline-flex h-8 items-center rounded-none border border-border bg-background px-2.5 text-xs text-foreground whitespace-nowrap hover:bg-muted/60 disabled:opacity-50"
                    >
                      {m.isEnabled ? 'Disable' : 'Enable'}
                    </button>
                    {m.credentialStatus === 'active' && (
                      <button
                        type="button"
                        disabled={busyModelId === m.modelId}
                        onClick={() => void handleRevokeKey(m.modelId)}
                        className="inline-flex h-8 items-center rounded-none border border-border bg-background px-2.5 text-xs text-amber-300 whitespace-nowrap hover:bg-muted/60 disabled:opacity-50"
                      >
                        Revoke key
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyModelId === m.modelId}
                      onClick={() => void handleDeleteModel(m.modelId)}
                      aria-label="Delete model"
                      className="inline-flex h-8 items-center rounded-none border border-border bg-background px-2 text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>

                {rotatingModelId === m.modelId && (
                  <div className="flex flex-col gap-2 rounded-none border border-border bg-background p-3 sm:flex-row sm:items-center">
                    <input
                      type="password"
                      value={rotateKeyValue}
                      onChange={(e) => setRotateKeyValue(e.target.value)}
                      placeholder="Enter new API key (AES-256-GCM re-encrypted)"
                      className="h-8 flex-1 rounded-none border border-border bg-card px-2.5 font-mono text-xs text-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRotateKey(m.modelId)}
                      className="h-8 rounded-none bg-primary px-3 text-xs font-medium text-primary-foreground whitespace-nowrap"
                    >
                      Save rotated key
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRotatingModelId(null);
                        setRotateKeyValue('');
                      }}
                      className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Connect as Agent (MCP) quickstart */}
      <ConnectAsAgentPanel />

      {/* Supported providers reference */}
      <div className="rounded-none border border-border bg-card">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">Provider compatibility</h2>
        </div>
        <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
          {providers.map((p) => (
            <div
              key={p.id}
              className={cn('bg-card p-4 text-xs', p.enabled === false && 'opacity-60')}
              title={p.enabled === false ? p.disabledReason ?? 'Disabled by feature flag' : undefined}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium text-foreground">{p.displayName}</div>
                {p.id === 'custom_http' && p.enabled !== false && (
                  <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                    Universal
                  </span>
                )}
                {p.enabled === false && (
                  <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    disabled
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                auth: {p.authHeaderType} · stream: {p.supportsStreaming ? 'yes' : 'no'}
              </div>
              <p className="mt-2 leading-relaxed text-muted-foreground">{p.notes}</p>
              {p.enabled === false && p.disabledReason && (
                <p className="mt-1.5 text-[11px] text-amber-300">{p.disabledReason}</p>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
