import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  History,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Unplug,
  XCircle,
  Zap,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import { ConnectorCard, EmptyState, PageHero, SectionBand, StatCard } from '@/src/components/shared/page';

type ConnectorCategory =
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

interface ConnectorRateLimitInfo {
  requestsPerMinute: number;
  maxConcurrency: number;
  requestsPerSecond?: number;
}

interface ConnectorConfigField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'password' | 'number' | 'select' | 'boolean' | 'textarea';
  required: boolean;
  placeholder?: string;
  description?: string;
  options?: string[];
}

interface ConnectorManifest {
  connectorId: string;
  provider: string;
  category: ConnectorCategory;
  displayName: string;
  version: string;
  implemented: boolean;
  description: string;
  authTypes: string[];
  defaultAuthType: string;
  supportsPermissionsSync: boolean;
  permissionNotes: string;
  rateLimitInfo?: ConnectorRateLimitInfo;
  license?: string;
  featureFlag?: string;
  requiredConfigFields: ConnectorConfigField[];
  supportedWebhookEvents: string[];
}

interface ConnectorRecord {
  connectorId: string;
  provider: string;
  category: ConnectorCategory;
  displayName: string;
  authType: string;
  status: 'available' | 'configured' | 'connected' | 'synchronizing' | 'failed' | 'disconnected';
  credentialMaskedPreview: string | null;
  credentialStatus: 'active' | 'revoked' | 'none';
  webhookConfigured: boolean;
  config: Record<string, unknown>;
  destinationSpaceIds: string[];
  selectedResourceIds: string[];
  syncMode: 'full' | 'incremental';
  syncIntervalSeconds: number;
  deletionPolicy: 'archive' | 'remove_from_spaces' | 'retain_history' | 'require_admin_review';
  permissionPolicy: 'sync_strict' | 'admin_only_if_unknown' | 'space_default';
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
}

interface KnowledgeSpaceSummary {
  spaceId: string;
  name: string;
}

interface SyncJobRecord {
  jobId: string;
  triggerType: string;
  syncMode: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  discoveredCount: number;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  deletedCount: number;
  failedCount: number;
  errorSummary: string | null;
  deadLetterReason: string | null;
  createdAt: string;
}

interface ConnectorResourceRecord {
  id: string;
  externalResourceId: string;
  resourceType: string;
  name: string;
  syncStatus: string;
  artifactId: string | null;
  latestVersionId: string | null;
  lastImportedAt: string | null;
}

interface ConnectorPermissionRecord {
  permissionId: string;
  externalResourceId: string;
  principalType: string;
  principalId: string;
  sourceRole: string;
  mappedAccessLevel: string;
}

const CONNECTOR_CATEGORIES: ConnectorCategory[] = [
  'cloud_storage',
  'communication',
  'knowledge_management',
  'software_development',
  'databases',
  'business_systems',
  'research',
  'regulatory',
  'community',
  'media',
];

const CATEGORY_LABELS: Record<ConnectorCategory | 'all', string> = {
  all: 'All Categories',
  cloud_storage: 'Cloud Storage',
  communication: 'Communication',
  knowledge_management: 'Knowledge Base',
  software_development: 'Dev & Code',
  databases: 'Databases',
  business_systems: 'APIs & Business',
  research: 'Research & Academic',
  regulatory: 'Regulatory & Filings',
  community: 'Community & Q&A',
  media: 'Media & Video',
};

function formatRateLimitBadge(info?: ConnectorRateLimitInfo): string {
  if (!info) return 'Standard quota';
  const base =
    typeof info.requestsPerSecond === 'number'
      ? `${info.requestsPerSecond} req/s (${info.requestsPerMinute} rpm)`
      : `${info.requestsPerMinute} rpm`;
  return `${base} · ${info.maxConcurrency} conc`;
}

function statusBadge(status: ConnectorRecord['status']) {
  switch (status) {
    case 'connected':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'synchronizing':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'failed':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'disconnected':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
}

export function ConnectorsSection() {
  const [catalog, setCatalog] = useState<ConnectorManifest[]>([]);
  const [connectors, setConnectors] = useState<ConnectorRecord[]>([]);
  const [spaces, setSpaces] = useState<KnowledgeSpaceSummary[]>([]);
  const [deadLetterJobs, setDeadLetterJobs] = useState<SyncJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<ConnectorCategory | 'all'>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>('google_drive');
  const [displayName, setDisplayName] = useState('');
  const [authType, setAuthType] = useState('api_token');
  const [secretToken, setSecretToken] = useState('');
  const [dbConnStr, setDbConnStr] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [configDraft, setConfigDraft] = useState<Record<string, unknown>>({});
  const [destSpaceIds, setDestSpaceIds] = useState<string[]>([]);
  const [syncMode, setSyncMode] = useState<'full' | 'incremental'>('incremental');
  const [syncIntervalSeconds, setSyncIntervalSeconds] = useState(3600);
  const [deletionPolicy, setDeletionPolicy] = useState<ConnectorRecord['deletionPolicy']>('remove_from_spaces');
  const [permissionPolicy, setPermissionPolicy] = useState<ConnectorRecord['permissionPolicy']>('admin_only_if_unknown');
  const [submitting, setSubmitting] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeConnectorId, setActiveConnectorId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'history' | 'resources' | 'permissions'>('history');
  const [historyJobs, setHistoryJobs] = useState<SyncJobRecord[]>([]);
  const [resources, setResources] = useState<ConnectorResourceRecord[]>([]);
  const [permissions, setPermissions] = useState<ConnectorPermissionRecord[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, connRes, spaceRes, dlRes] = await Promise.all([
        apiRequest<{ catalog: ConnectorManifest[] }>('/api/model-intelligence/connectors/catalog'),
        apiRequest<{ connectors: ConnectorRecord[] }>('/api/model-intelligence/connectors'),
        apiRequest<{ spaces: KnowledgeSpaceSummary[] }>('/api/model-intelligence/spaces').catch(() => ({ spaces: [] })),
        apiRequest<{ jobs: SyncJobRecord[] }>('/api/model-intelligence/connectors/dead-letter').catch(() => ({ jobs: [] })),
      ]);
      setCatalog(catRes.catalog ?? []);
      setConnectors(connRes.connectors ?? []);
      setSpaces(spaceRes.spaces ?? []);
      setDeadLetterJobs(dlRes.jobs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load connectors.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadInspector = useCallback(async (connectorId: string) => {
    try {
      const [histRes, resList, permRes] = await Promise.all([
        apiRequest<{ jobs: SyncJobRecord[] }>(`/api/model-intelligence/connectors/${connectorId}/sync-history`),
        apiRequest<{ resources: ConnectorResourceRecord[] }>(`/api/model-intelligence/connectors/${connectorId}/resources`),
        apiRequest<{ permissions: ConnectorPermissionRecord[] }>(`/api/model-intelligence/connectors/${connectorId}/permissions`),
      ]);
      setHistoryJobs(histRes.jobs ?? []);
      setResources(resList.resources ?? []);
      setPermissions(permRes.permissions ?? []);
    } catch {
      // handled silently inside inspector
    }
  }, []);

  useEffect(() => {
    if (activeConnectorId) {
      void loadInspector(activeConnectorId);
    }
  }, [activeConnectorId, loadInspector]);

  const implementedCatalog = useMemo(() => catalog.filter((c) => c.implemented), [catalog]);
  const selectedManifest = useMemo(
    () => implementedCatalog.find((c) => c.provider === selectedProvider) ?? implementedCatalog[0] ?? null,
    [implementedCatalog, selectedProvider]
  );

  const visibleCategories = useMemo(
    () => (categoryFilter === 'all' ? CONNECTOR_CATEGORIES : [categoryFilter]),
    [categoryFilter]
  );

  const groupedCatalog = useMemo(() => {
    const map = new Map<ConnectorCategory, ConnectorManifest[]>();
    for (const cat of CONNECTOR_CATEGORIES) {
      map.set(cat, []);
    }
    for (const item of catalog) {
      const bucket = map.get(item.category);
      if (bucket) {
        bucket.push(item);
      } else {
        map.set(item.category, [item]);
      }
    }
    return map;
  }, [catalog]);

  const handleOpenAddFor = (manifest: ConnectorManifest) => {
    if (!manifest.implemented) return;
    setSelectedProvider(manifest.provider);
    setAuthType(manifest.defaultAuthType);
    setDisplayName(`${manifest.displayName} Source`);
    setConfigDraft({});
    setSecretToken('');
    setDbConnStr('');
    setWebhookSecret('');
    setShowAdd(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedManifest) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      const secret: Record<string, string> = {};
      if (authType === 'db_credentials') {
        if (dbConnStr.trim()) secret.connectionString = dbConnStr.trim();
      } else if (secretToken.trim()) {
        if (authType === 'oauth2') secret.accessToken = secretToken.trim();
        else secret.apiToken = secretToken.trim();
      }

      await apiRequest('/api/model-intelligence/connectors', {
        method: 'POST',
        body: JSON.stringify({
          provider: selectedManifest.provider,
          displayName: displayName.trim() || selectedManifest.displayName,
          authType,
          config: configDraft,
          secret: Object.keys(secret).length > 0 ? secret : null,
          webhookSecret: webhookSecret.trim() || null,
          destinationSpaceIds: destSpaceIds,
          syncMode,
          syncIntervalSeconds: Number(syncIntervalSeconds) || 0,
          deletionPolicy,
          permissionPolicy,
        }),
      });
      setShowAdd(false);
      setSecretToken('');
      setDbConnStr('');
      setWebhookSecret('');
      setNotice('Connector saved in configured state. Run Test Connection to verify access before syncing.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create connector.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (connectorId: string) => {
    setBusyId(connectorId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; latencyMs: number; error?: string }>(
        `/api/model-intelligence/connectors/${connectorId}/test`,
        { method: 'POST' }
      );
      setNotice(
        res.ok
          ? `Connection verified in ${res.latencyMs}ms.`
          : `Connection failed: ${res.error || 'Authentication or reachability error.'}`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (connectorId: string, mode: 'full' | 'incremental' = 'incremental') => {
    setBusyId(connectorId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ job: SyncJobRecord }>(
        `/api/model-intelligence/connectors/${connectorId}/sync`,
        { method: 'POST', body: JSON.stringify({ syncMode: mode }) }
      );
      const j = res.job;
      setNotice(
        `Sync ${j.status}: ${j.importedCount} imported, ${j.updatedCount} updated, ${j.skippedCount} skipped, ${j.failedCount} failed.`
      );
      await loadAll();
      if (activeConnectorId === connectorId) await loadInspector(connectorId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelJob = async (connectorId: string, jobId: string) => {
    try {
      await apiRequest(`/api/model-intelligence/connectors/${connectorId}/sync/${jobId}/cancel`, {
        method: 'POST',
      });
      await loadInspector(connectorId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel sync job.');
    }
  };

  const handleDisconnect = async (connectorId: string) => {
    setBusyId(connectorId);
    try {
      await apiRequest(`/api/model-intelligence/connectors/${connectorId}/disconnect`, { method: 'POST' });
      setNotice('Connector disconnected and stored credentials revoked.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (connectorId: string) => {
    setBusyId(connectorId);
    try {
      await apiRequest(`/api/model-intelligence/connectors/${connectorId}`, { method: 'DELETE' });
      if (activeConnectorId === connectorId) setActiveConnectorId(null);
      setNotice('Connector removed. Immutable Raw Vault history remains preserved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete connector.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Ingestion · External Sources"
        title="Universal Connectors"
        subline="Connect external apps, repositories, and databases directly into the Raw Vault, Extraction, Knowledge Spaces, and Hybrid Retrieval pipeline."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-4 text-xs font-semibold text-oz-lime transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Connector
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Configured"
          value={String(connectors.length)}
          tickerValue={connectors.length}
          detail="Active + paused sync sources"
          icon={Plug}
        />
        <StatCard
          variant="lime"
          label="Connected"
          value={String(connectors.filter((c) => c.status === 'connected').length)}
          tickerValue={connectors.filter((c) => c.status === 'connected').length}
          detail="Verified live connections"
          icon={CheckCircle2}
        />
        <StatCard
          label="Catalog Available"
          value={String(implementedCatalog.length)}
          tickerValue={implementedCatalog.length}
          detail="Ready to configure"
          icon={Database}
        />
        <StatCard
          variant={deadLetterJobs.length > 0 ? 'ink' : 'stone'}
          label="Dead-Letter Jobs"
          value={String(deadLetterJobs.length)}
          tickerValue={deadLetterJobs.length}
          detail={deadLetterJobs.length === 0 ? 'All sync retries healthy' : 'Requires inspection'}
          icon={ShieldAlert}
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-none border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-none border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {deadLetterJobs.length > 0 && (
        <div className="flex items-start gap-2 rounded-none border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>
            {deadLetterJobs.length} sync job{deadLetterJobs.length === 1 ? '' : 's'} moved to dead-letter queue after exhausting retries.
          </span>
        </div>
      )}

      {/* Add Connector Form */}
      {showAdd && selectedManifest && (
        <form onSubmit={handleCreate} className="space-y-4 rounded-none border border-oz-ink bg-oz-stone p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Configure {selectedManifest.displayName}</h2>
            <button type="button" onClick={() => setShowAdd(false)} className="text-xs text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Provider</span>
              <select
                value={selectedProvider}
                onChange={(e) => {
                  const next = implementedCatalog.find((m) => m.provider === e.target.value);
                  setSelectedProvider(e.target.value);
                  if (next) {
                    setAuthType(next.defaultAuthType);
                    setConfigDraft({});
                  }
                }}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                {implementedCatalog.map((m) => (
                  <option key={m.provider} value={m.provider}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Display Name</span>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Engineering Docs Sync"
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Auth Method</span>
              <select
                value={authType}
                onChange={(e) => setAuthType(e.target.value)}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                {selectedManifest.authTypes.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedManifest.requiredConfigFields.length > 0 && (
            <div className="grid gap-3 md:grid-cols-2">
              {selectedManifest.requiredConfigFields.map((field) => (
                <label key={field.key} className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">
                    {field.label} {field.required && <span className="text-red-500">*</span>}
                  </span>
                  {field.type === 'boolean' ? (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="checkbox"
                        checked={Boolean(configDraft[field.key])}
                        onChange={(e) => setConfigDraft((d) => ({ ...d, [field.key]: e.target.checked }))}
                      />
                      <span className="text-muted-foreground">Enabled</span>
                    </div>
                  ) : field.type === 'select' && field.options ? (
                    <select
                      value={String(configDraft[field.key] ?? field.options[0] ?? '')}
                      onChange={(e) => setConfigDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                      className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                    >
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={field.type === 'number' ? 'number' : 'text'}
                      required={field.required}
                      value={String(configDraft[field.key] ?? '')}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setConfigDraft((d) => ({
                          ...d,
                          [field.key]: field.type === 'number' ? Number(e.target.value) : e.target.value,
                        }))
                      }
                      className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                    />
                  )}
                </label>
              ))}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {authType === 'db_credentials' ? (
              <label className="space-y-1 text-xs">
                <span className="font-medium text-foreground">PostgreSQL Connection String (encrypted at rest)</span>
                <input
                  type="password"
                  value={dbConnStr}
                  onChange={(e) => setDbConnStr(e.target.value)}
                  placeholder="postgresql://readonly:••••@db.example.com:5432/app"
                  className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs font-mono"
                />
              </label>
            ) : authType !== 'none' ? (
              <label className="space-y-1 text-xs">
                <span className="font-medium text-foreground">Access Token / API Key / PAT (encrypted at rest)</span>
                <input
                  type="password"
                  value={secretToken}
                  onChange={(e) => setSecretToken(e.target.value)}
                  placeholder="Enter credential — never displayed after save"
                  className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs font-mono"
                />
              </label>
            ) : null}

            {selectedManifest.supportedWebhookEvents.length > 0 && (
              <label className="space-y-1 text-xs">
                <span className="font-medium text-foreground">Webhook HMAC Secret (optional)</span>
                <input
                  type="password"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder="Used to verify signed webhook deliveries"
                  className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs font-mono"
                />
              </label>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Sync Mode</span>
              <select
                value={syncMode}
                onChange={(e) => setSyncMode(e.target.value as 'full' | 'incremental')}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                <option value="incremental">Incremental</option>
                <option value="full">Full Sync</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Schedule (seconds, 0 = manual)</span>
              <input
                type="number"
                min={0}
                value={syncIntervalSeconds}
                onChange={(e) => setSyncIntervalSeconds(Number(e.target.value))}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Deletion Policy</span>
              <select
                value={deletionPolicy}
                onChange={(e) => setDeletionPolicy(e.target.value as ConnectorRecord['deletionPolicy'])}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                <option value="remove_from_spaces">Remove from Spaces (keep Vault)</option>
                <option value="archive">Archive / Exclude</option>
                <option value="retain_history">Retain History</option>
                <option value="require_admin_review">Flag for Admin Review</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Permission Policy</span>
              <select
                value={permissionPolicy}
                onChange={(e) => setPermissionPolicy(e.target.value as ConnectorRecord['permissionPolicy'])}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                <option value="admin_only_if_unknown">Admin-only if ACL unknown</option>
                <option value="sync_strict">Strict source ACL sync</option>
                <option value="space_default">Use Space defaults</option>
              </select>
            </label>
          </div>

          {spaces.length > 0 && (
            <div className="space-y-1.5 text-xs">
              <span className="font-medium text-foreground">Destination Knowledge Spaces</span>
              <div className="flex flex-wrap gap-2">
                {spaces.map((s) => {
                  const checked = destSpaceIds.includes(s.spaceId);
                  return (
                    <label
                      key={s.spaceId}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1.5 rounded-none border px-2.5 py-1.5',
                        checked ? 'border-indigo-300 bg-indigo-50 text-indigo-800' : 'border-border bg-white text-foreground'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDestSpaceIds((prev) =>
                            checked ? prev.filter((id) => id !== s.spaceId) : [...prev, s.spaceId]
                          )
                        }
                      />
                      <span>{s.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
              Credentials are encrypted with AES-256-GCM before persistence.
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Connector'}
            </button>
          </div>
        </form>
      )}

      {/* Configured Connectors */}
      <SectionBand
        surface="white"
        eyebrow="Active syncs"
        title={`Configured Connections (${connectors.length})`}
        className="border-oz-ink"
      >
        {connectors.length === 0 ? (
          <EmptyState
            icon={Plug}
            title="No connectors configured yet"
            description="No connectors configured yet. Select a provider from the catalog below to connect a source."
          />
        ) : (
          <div className="grid gap-3">
            {connectors.map((c) => (
              <div key={c.connectorId} className="rounded-none border border-oz-ink bg-oz-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Plug className="h-4 w-4 text-oz-indigo" />
                      <span className="text-sm font-semibold text-oz-ink">{c.displayName}</span>
                      <span className={cn('rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase', statusBadge(c.status))}>
                        {c.status}
                      </span>
                      <span className="rounded-none border border-oz-line bg-oz-mist px-1.5 py-0.5 font-mono text-[10px] text-oz-muted">
                        {c.provider}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                      <span>Auth: {c.authType}</span>
                      <span>Credential: {c.credentialMaskedPreview || 'none'}</span>
                      <span>Mode: {c.syncMode}</span>
                      <span>Deletion: {c.deletionPolicy}</span>
                      {c.lastSyncAt && <span>Last sync: {new Date(c.lastSyncAt).toLocaleString()}</span>}
                    </div>
                    {c.lastTestError && c.lastTestStatus === 'error' && (
                      <div className="mt-1 text-[11px] text-red-600">{c.lastTestError}</div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === c.connectorId}
                      onClick={() => void handleTest(c.connectorId)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-50"
                    >
                      <Zap className="h-3 w-3" /> Test
                    </button>
                    <button
                      type="button"
                      disabled={busyId === c.connectorId || c.status === 'disconnected'}
                      onClick={() => void handleSync(c.connectorId, c.syncMode)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw className={cn('h-3 w-3', busyId === c.connectorId && 'animate-spin')} /> Sync Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveConnectorId(activeConnectorId === c.connectorId ? null : c.connectorId)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-50"
                    >
                      <History className="h-3 w-3" /> Inspect
                    </button>
                    <button
                      type="button"
                      disabled={busyId === c.connectorId}
                      onClick={() => void handleDisconnect(c.connectorId)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-[11px] font-medium text-amber-700 hover:bg-amber-50"
                    >
                      <Unplug className="h-3 w-3" /> Disconnect
                    </button>
                    <button
                      type="button"
                      disabled={busyId === c.connectorId}
                      onClick={() => void handleDelete(c.connectorId)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {activeConnectorId === c.connectorId && (
                  <div className="mt-4 border-t border-border pt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      {(['history', 'resources', 'permissions'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setInspectorTab(tab)}
                          className={cn(
                            'rounded-none px-2.5 py-1 text-xs font-medium capitalize',
                            inspectorTab === tab ? 'bg-foreground text-white' : 'bg-slate-100 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>

                    {inspectorTab === 'history' && (
                      <div className="space-y-1.5 text-xs">
                        {historyJobs.length === 0 ? (
                          <div className="text-muted-foreground">No sync jobs yet.</div>
                        ) : (
                          historyJobs.map((j) => (
                            <div key={j.jobId} className="flex flex-wrap items-center justify-between gap-2 rounded-none border border-border bg-oz-mist px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] uppercase font-semibold">{j.status}</span>
                                <span className="text-muted-foreground">
                                  {j.triggerType} · {j.syncMode} · +{j.importedCount} / ~{j.updatedCount} / ={j.skippedCount} / !{j.failedCount}
                                </span>
                                {j.errorSummary && <span className="text-red-600 truncate max-w-xs">{j.errorSummary}</span>}
                              </div>
                              {(j.status === 'queued' || j.status === 'running') && (
                                <button
                                  type="button"
                                  onClick={() => void handleCancelJob(c.connectorId, j.jobId)}
                                  className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:underline"
                                >
                                  <XCircle className="h-3 w-3" /> Cancel
                                </button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {inspectorTab === 'resources' && (
                      <div className="space-y-1.5 text-xs">
                        {resources.length === 0 ? (
                          <div className="text-muted-foreground">No imported resources tracked yet.</div>
                        ) : (
                          resources.map((r) => (
                            <div key={r.id} className="flex items-center justify-between rounded-none border border-border bg-oz-mist px-3 py-2">
                              <div className="min-w-0">
                                <span className="font-medium text-foreground">{r.name}</span>
                                <span className="ml-2 font-mono text-[10px] text-muted-foreground">{r.externalResourceId}</span>
                              </div>
                              <span className="font-mono text-[10px] uppercase text-muted-foreground">{r.syncStatus}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {inspectorTab === 'permissions' && (
                      <div className="space-y-1.5 text-xs">
                        {permissions.length === 0 ? (
                          <div className="text-muted-foreground">No source ACL entries synced yet. Unknown ACLs fail closed under admin_only_if_unknown.</div>
                        ) : (
                          permissions.map((p) => (
                            <div key={p.permissionId} className="flex items-center justify-between rounded-none border border-border bg-oz-mist px-3 py-2">
                              <span>{p.principalType}:{p.principalId} ({p.externalResourceId})</span>
                              <span className="font-mono text-[10px]">{p.sourceRole} → {p.mappedAccessLevel}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionBand>

      {/* Multi-Category Catalog */}
      <SectionBand
        surface="stone"
        eyebrow="Provider directory"
        title="Connector Catalog"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(CATEGORY_LABELS) as Array<ConnectorCategory | 'all'>).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'cursor-pointer rounded-none border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  categoryFilter === cat
                    ? 'border-oz-ink bg-oz-ink text-oz-lime'
                    : 'border-oz-line bg-oz-white text-oz-muted hover:border-oz-ink hover:text-oz-ink'
                )}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        }
      >

        <div className="space-y-5">
          {visibleCategories.map((cat) => {
            const items = groupedCatalog.get(cat) ?? [];
            return (
              <section
                key={cat}
                data-testid={`connector-category-group-${cat}`}
                className="space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-border/70 pb-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                    {CATEGORY_LABELS[cat]}
                  </h3>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {items.length} {items.length === 1 ? 'connector' : 'connectors'}
                  </span>
                </div>

                {items.length === 0 ? (
                  <div
                    data-testid={`connector-category-empty-${cat}`}
                    className="rounded-none border border-dashed border-border bg-oz-mist p-4 text-center text-xs text-muted-foreground"
                  >
                    No connectors available in {CATEGORY_LABELS[cat]} yet.
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((item) => (
                      <div key={item.provider} data-testid={`connector-card-${item.provider}`} className="h-full">
                        <ConnectorCard
                          icon={item.category === 'databases' ? Database : Search}
                          name={item.displayName}
                          meta={CATEGORY_LABELS[item.category]}
                          description={item.description}
                          statusLabel={item.implemented ? 'Available' : item.featureFlag ? 'Flag Gated' : 'Planned'}
                          statusTone={item.implemented ? 'connected' : item.featureFlag ? 'warning' : 'idle'}
                          className={!item.implemented ? 'border-dashed bg-oz-mist' : undefined}
                          action={
                            item.implemented ? (
                              <button
                                type="button"
                                onClick={() => handleOpenAddFor(item)}
                                className="cursor-pointer rounded-none border border-oz-ink bg-oz-white px-2.5 py-1 text-[11px] font-semibold text-oz-ink hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
                              >
                                Configure
                              </button>
                            ) : (
                              <span className="font-mono text-[10px] text-oz-muted">
                                {item.featureFlag ? `Enable ${item.featureFlag}=true` : 'Roadmap'}
                              </span>
                            )
                          }
                        >
                          <div className="flex flex-wrap gap-1.5">
                            <span
                              data-testid={`connector-license-badge-${item.provider}`}
                              className="rounded-none border border-oz-line bg-oz-mist px-1.5 py-0.5 font-mono text-[10px] text-oz-ink"
                            >
                              License: {item.license ?? 'Provider Terms'}
                            </span>
                            <span
                              data-testid={`connector-ratelimit-badge-${item.provider}`}
                              className="rounded-none border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-oz-indigo"
                            >
                              {formatRateLimitBadge(item.rateLimitInfo)}
                            </span>
                          </div>
                        </ConnectorCard>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </SectionBand>
    </div>
  );
}
