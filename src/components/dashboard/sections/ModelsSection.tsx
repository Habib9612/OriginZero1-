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
import {
  ConnectorCard,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
} from '@/src/components/shared/page';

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
      return 'border-indigo-300 bg-indigo-50 text-indigo-800';
    case 'llamafactory':
      return 'border-emerald-300 bg-emerald-50 text-emerald-800';
    case 'openai':
      return 'border-sky-300 bg-sky-50 text-sky-800';
    case 'anthropic':
      return 'border-amber-300 bg-amber-50 text-amber-800';
    case 'gemini':
      return 'border-blue-300 bg-blue-50 text-blue-800';
    case 'custom_http':
      return 'border-violet-300 bg-violet-50 text-violet-800';
    default:
      return 'border-oz-line bg-oz-mist text-oz-ink';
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
      <PageHero
        compact
        variant="light"
        eyebrow="BYOM Gateway · Credentials"
        title="Models"
        subline="Connect your own AI providers with encrypted credentials. Swap models without rebuilding Knowledge Spaces or retrieval indexes."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-10 cursor-pointer items-center gap-2 whitespace-nowrap rounded-none border border-oz-ink bg-oz-white px-3.5 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex h-10 cursor-pointer items-center gap-2 whitespace-nowrap rounded-none border border-oz-ink bg-oz-ink px-4 text-xs font-semibold text-oz-lime transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <Plus className="size-3.5" />
              Connect model
            </button>
          </>
        }
      />

      {!encryptionConfigured && (
        <div className="flex items-start gap-3 rounded-none border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold text-amber-950">Encryption key not configured</p>
            <p className="mt-0.5 text-amber-900/90">
              Set <span className="font-mono font-semibold text-amber-950">ORIGINZERO_MODEL_ENCRYPTION_KEY</span> on the server before storing API credentials. Saving encrypted secrets fails closed until configured.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2.5 rounded-none border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2.5 rounded-none border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-700" />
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Configured models"
          value={String(models.length)}
          tickerValue={models.length}
          detail={`${models.filter((m) => m.isEnabled).length} enabled`}
          icon={KeyRound}
        />
        <StatCard
          label="Workspace requests"
          value={String(usage?.totalRequests ?? 0)}
          tickerValue={usage?.totalRequests ?? 0}
          detail={usage ? `Avg ${usage.avgLatencyMs.toFixed(0)} ms` : 'Across connected providers'}
          icon={Zap}
        />
        <StatCard
          label="Reported tokens"
          value={
            usage && (usage.totalInputTokens !== null || usage.totalOutputTokens !== null)
              ? ((usage.totalInputTokens ?? 0) + (usage.totalOutputTokens ?? 0)).toLocaleString()
              : '—'
          }
          tickerValue={
            usage && (usage.totalInputTokens !== null || usage.totalOutputTokens !== null)
              ? (usage.totalInputTokens ?? 0) + (usage.totalOutputTokens ?? 0)
              : undefined
          }
          detail="Input + output tokens"
        />
        <StatCard
          variant="stone"
          label={
            usage?.totalActualCostUsd !== null && usage?.totalActualCostUsd !== undefined
              ? 'Actual LiteLLM spend'
              : 'Configured cost est.'
          }
          value={
            usage?.totalActualCostUsd !== null && usage?.totalActualCostUsd !== undefined
              ? `$${usage.totalActualCostUsd.toFixed(6)}`
              : usage?.totalEstimatedCostUsd !== null && usage?.totalEstimatedCostUsd !== undefined
                ? `$${usage.totalEstimatedCostUsd.toFixed(4)}`
                : '—'
          }
          detail={usage?.totalActualCostUsd != null ? 'Real spend' : 'Estimated'}
        />
      </div>

      {/* Connected models */}
      <SectionBand surface="white" eyebrow="Active routing" title="Connected models" className="border-oz-ink">
        {loading ? (
          <div className="p-8 text-center text-xs text-oz-muted">Loading models...</div>
        ) : models.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No models connected yet"
            description="No models connected yet — scan for local models or add an endpoint to get started."
            actionLabel={!showAdd ? 'Connect a model' : undefined}
            onAction={!showAdd ? () => setShowAdd(true) : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {models.map((m) => {
              const modelUsage = usage?.byModel?.find((u) => u.modelId === m.modelId);
              const tone =
                m.configurationStatus === 'configured'
                  ? 'connected'
                  : m.configurationStatus === 'credential_revoked'
                    ? 'error'
                    : m.configurationStatus === 'disabled'
                      ? 'idle'
                      : 'warning';
              return (
                <ConnectorCard
                  key={m.modelId}
                  icon={KeyRound}
                  name={m.displayName}
                  meta={m.modelName}
                  statusLabel={m.configurationStatus.replace('_', ' ')}
                  statusTone={tone}
                  action={
                    <div className="flex w-full flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={busyModelId === m.modelId}
                        onClick={() => void handleTest(m.modelId)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-none border border-oz-ink bg-oz-white px-2.5 text-xs font-semibold text-oz-ink hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white disabled:opacity-50"
                      >
                        <Zap className="size-3" />
                        Test
                      </button>
                      {!m.isDefault && (
                        <button
                          type="button"
                          disabled={busyModelId === m.modelId}
                          onClick={() => void handleSetDefault(m.modelId)}
                          className="inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-none border border-oz-line bg-oz-white px-2.5 text-xs font-medium text-oz-ink hover:border-oz-ink hover:bg-oz-stone disabled:opacity-50"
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
                        className="inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-none border border-oz-line bg-oz-white px-2.5 text-xs font-medium text-oz-ink hover:border-oz-ink hover:bg-oz-stone disabled:opacity-50"
                      >
                        Rotate key
                      </button>
                      <button
                        type="button"
                        disabled={busyModelId === m.modelId}
                        onClick={() => void handleToggleEnabled(m)}
                        className="inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-none border border-oz-line bg-oz-white px-2.5 text-xs font-medium text-oz-ink hover:border-oz-ink hover:bg-oz-stone disabled:opacity-50"
                      >
                        {m.isEnabled ? 'Disable' : 'Enable'}
                      </button>
                      {m.credentialStatus === 'active' && (
                        <button
                          type="button"
                          disabled={busyModelId === m.modelId}
                          onClick={() => void handleRevokeKey(m.modelId)}
                          className="inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-none border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
                          Revoke key
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyModelId === m.modelId}
                        onClick={() => void handleDeleteModel(m.modelId)}
                        aria-label="Delete model"
                        className="inline-flex h-8 cursor-pointer items-center rounded-none border border-red-300 bg-oz-white px-2 text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  }
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase',
                          getProviderBadgeClass(m.provider)
                        )}
                      >
                        {m.provider}
                      </span>
                      {m.provider === 'custom_http' && (
                        <span className="rounded-none border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800">
                          Universal
                        </span>
                      )}
                      {m.isDefault && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-oz-indigo">
                          <Star className="size-3 fill-current" />
                          Default
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 text-xs text-oz-muted">
                      <div>
                        Key:{' '}
                        <span className="font-mono text-oz-ink">
                          {m.credentialMaskedPreview ||
                            (m.provider === 'ollama' || m.provider === 'litellm' || m.provider === 'llamafactory'
                              ? 'Env / optional'
                              : 'None')}
                        </span>
                      </div>
                      <div>
                        Pricing:{' '}
                        {m.pricing.source === 'customer_configured'
                          ? `$${m.pricing.inputCostPer1MTokensUsd ?? '—'} in / $${m.pricing.outputCostPer1MTokensUsd ?? '—'} out`
                          : 'Unknown'}
                      </div>
                      {modelUsage && modelUsage.avgActualCostPerRequestUsd !== null && (
                        <div className="font-mono text-[11px] font-medium text-oz-indigo">
                          LiteLLM cost/req: ${modelUsage.avgActualCostPerRequestUsd.toFixed(6)} (real)
                        </div>
                      )}
                      {modelUsage &&
                        modelUsage.avgActualCostPerRequestUsd === null &&
                        modelUsage.estimatedCostUsd !== null && (
                          <div className="font-mono text-[11px] text-oz-muted">
                            Total est.: ${modelUsage.estimatedCostUsd.toFixed(4)} (modeled)
                          </div>
                        )}
                      {m.lastTestStatus && (
                        <div
                          className={cn(
                            'text-[11px] font-medium',
                            m.lastTestStatus === 'ok' ? 'text-emerald-700' : 'text-red-700'
                          )}
                        >
                          Last test: {m.lastTestStatus}
                          {m.lastTestError ? ` (${m.lastTestError})` : ''}
                        </div>
                      )}
                    </div>

                    {rotatingModelId === m.modelId && (
                      <div className="flex flex-col gap-2 rounded-none border border-oz-ink bg-oz-stone p-3">
                        <input
                          type="password"
                          value={rotateKeyValue}
                          onChange={(e) => setRotateKeyValue(e.target.value)}
                          placeholder="Enter new API key (AES-256-GCM re-encrypted)"
                          className="h-8 w-full rounded-none border border-oz-ink bg-oz-white px-2.5 font-mono text-xs text-oz-ink"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRotateKey(m.modelId)}
                            className="h-8 cursor-pointer whitespace-nowrap rounded-none border border-oz-ink bg-oz-ink px-3 text-xs font-semibold text-oz-lime hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
                          >
                            Save rotated key
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRotatingModelId(null);
                              setRotateKeyValue('');
                            }}
                            className="h-8 cursor-pointer px-2 text-xs font-medium text-oz-muted hover:text-oz-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </ConnectorCard>
              );
            })}
            <ConnectorCard
              dashed
              icon={Plus}
              name="Connect a model"
              description="Add OpenAI, Anthropic, Gemini, LiteLLM, Ollama, or any OpenAI-compatible HTTP endpoint."
              onClick={() => setShowAdd(true)}
            />
          </div>
        )}
      </SectionBand>

      {/* Connect as Agent (MCP) quickstart */}
      <ConnectAsAgentPanel />

      {/* Supported providers reference */}
      <SectionBand surface="stone" eyebrow="Compatibility matrix" title="Provider compatibility">
        <div className="grid grid-cols-1 gap-px border border-oz-ink bg-oz-ink sm:grid-cols-2 lg:grid-cols-3">
          {providers.map((p) => (
            <div
              key={p.id}
              className={cn('bg-oz-white p-4 text-xs', p.enabled === false && 'opacity-70')}
              title={p.enabled === false ? p.disabledReason ?? 'Disabled by feature flag' : undefined}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-oz-ink">{p.displayName}</div>
                {p.id === 'custom_http' && p.enabled !== false && (
                  <span className="rounded-none border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800">
                    Universal
                  </span>
                )}
                {p.enabled === false && (
                  <span className="rounded-none border border-oz-line bg-oz-mist px-1.5 py-0.5 font-mono text-[10px] text-oz-muted">
                    disabled
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-oz-muted">
                auth: {p.authHeaderType} · stream: {p.supportsStreaming ? 'yes' : 'no'}
              </div>
              <p className="mt-2 leading-relaxed text-oz-muted">{p.notes}</p>
              {p.enabled === false && p.disabledReason && (
                <p className="mt-1.5 text-[11px] font-medium text-amber-800">{p.disabledReason}</p>
              )}
            </div>
          ))}
        </div>
      </SectionBand>
    </div>
  );
}
