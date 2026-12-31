import { useState, useEffect, useCallback } from 'react';
import {
  Key,
  Play,
  History,
  BarChart3,
  BookOpen,
  Copy,
  Check,
  RefreshCw,
  Database,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  LogIn,
  LogOut,
  Trash2,
  User as UserIcon,
  Compass,
} from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { SourceIntelligencePanel } from '@/src/components/SourceIntelligencePanel';
import { BenchmarkDashboard } from '@/src/components/BenchmarkDashboard';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { cn } from '@/src/lib/utils';

type PortalTab = 'keys' | 'playground' | 'history' | 'benchmark' | 'intelligence' | 'docs';

interface RetrievalHistoryItem {
  requestId: string;
  url: string;
  layer: string;
  cacheStatus: string;
  latencyMs: number;
  qualityScore: number;
  timestamp: string;
}

interface ServerApiKeySummary {
  keyId?: string;
  tenantId: string;
  keyPrefix: string | null;
  label: string;
  environment?: string;
  isAdmin: boolean;
  isRevoked: boolean;
  concurrencyLimit: number;
  createdAt: string;
  lastUsedAt: string | null;
}

interface TenantUsageSummary {
  requestsCount: number;
  cacheHitsCount: number;
  costUnitsSum: number;
  failedCount: number;
}

export function DeveloperPortal() {
  const {
    ready: authReady,
    authenticated,
    user,
    activeOrg,
    logout,
    navigate,
    getDashboardHeaders,
  } = useCustomerAuth();

  const [activeTab, setActiveTab] = useState<PortalTab>('keys');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [serverAuthPolicy, setServerAuthPolicy] = useState<{
    requireApiKey: boolean;
    adminConfigured: boolean;
    liveStatus: string;
  } | null>(null);

  // In-memory connected API key authentication (never persisted)
  const [connectedApiKey, setConnectedApiKey] = useState<string | null>(null);
  const [inputApiKey, setInputApiKey] = useState('');
  const [keyConnecting, setKeyConnecting] = useState(false);
  const [keyAuthError, setKeyAuthError] = useState<string | null>(null);
  const [keySuccessMessage, setKeySuccessMessage] = useState<string | null>(null);

  const [newKeyLabel, setNewKeyLabel] = useState('Default Pilot Key');
  const [rawIssuedKey, setRawIssuedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [serverKeys, setServerKeys] = useState<ServerApiKeySummary[]>([]);
  const [connectedTenantId, setConnectedTenantId] = useState<string | null>(null);
  const [connectedAuthMode, setConnectedAuthMode] = useState<string | null>(null);
  const [tenantUsage, setTenantUsage] = useState<TenantUsageSummary | null>(null);

  // Playground state
  const [pgUrl, setPgUrl] = useState('https://news.ycombinator.com/rss');
  const [pgPolicy, setPgPolicy] = useState('balanced');
  const [pgLoading, setPgLoading] = useState(false);
  const [pgResult, setPgResult] = useState<any>(null);
  const [pgError, setPgError] = useState<string | null>(null);

  // History & Metrics
  const [historyItems, setHistoryItems] = useState<RetrievalHistoryItem[]>([]);
  const [dbHealth, setDbHealth] = useState<any>(null);
  const [backupMessage, setBackupMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const fetchServerAuthPolicy = async () => {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const data = await res.json();
        const policy = {
          requireApiKey: Boolean(data?.auth?.requireApiKey),
          adminConfigured: Boolean(data?.auth?.adminConfigured),
          liveStatus: String(data?.layers?.live || 'unknown'),
        };
        setServerAuthPolicy(policy);
        return policy;
      }
    } catch {}
    return null;
  };

  const initSession = async (): Promise<string | null> => {
    if (connectedApiKey) return connectedApiKey;
    if (authenticated) return 'customer_cookie_session';
    if (sessionToken) return sessionToken;
    await fetchServerAuthPolicy();
    return null;
  };

  const getEffectiveToken = async (): Promise<string | null> => {
    if (connectedApiKey) return connectedApiKey;
    if (authenticated) return 'customer_cookie_session';
    return await initSession();
  };

  const getHeaders = useCallback(
    (tokenOverride?: string | null) => {
      const base = getDashboardHeaders();
      const headers: Record<string, string> = {
        ...base,
        'Content-Type': 'application/json',
        'X-OriginZero-Preview': '1',
      };
      const effective = tokenOverride ?? connectedApiKey ?? sessionToken;
      if (effective && effective !== 'customer_cookie_session') {
        headers.Authorization = `Bearer ${effective}`;
      }
      return headers;
    },
    [connectedApiKey, sessionToken, getDashboardHeaders]
  );

  const loadKeysAndMetrics = async (activeKey?: string | null) => {
    setLoadingKeys(true);
    await fetchServerAuthPolicy();
    const token =
      activeKey !== undefined
        ? activeKey
        : connectedApiKey || (authenticated ? 'customer_cookie_session' : await initSession());

    if (!token) {
      setServerKeys([]);
      setConnectedTenantId(null);
      setConnectedAuthMode(null);
      setTenantUsage(null);
      setHistoryItems([]);
      setLoadingKeys(false);
      return;
    }

    try {
      const hdrs = getHeaders(token);
      const [histRes, dbRes, keysRes, usageRes] = await Promise.all([
        fetch('/api/history', { headers: hdrs, credentials: 'include' }),
        fetch('/api/db/health', { headers: hdrs, credentials: 'include' }),
        fetch('/api/keys', { headers: hdrs, credentials: 'include' }),
        fetch('/api/usage', { headers: hdrs, credentials: 'include' }),
      ]);

      if (histRes.ok) {
        const h = await histRes.json();
        setHistoryItems(h.history || []);
      }
      if (dbRes.ok) {
        const d = await dbRes.json();
        setDbHealth(d);
      }
      if (keysRes.ok) {
        const k = await keysRes.json();
        setServerKeys(Array.isArray(k.keys) ? k.keys : []);
        setConnectedTenantId(k.tenantId || null);
        setConnectedAuthMode(k.authMode || null);
      }
      if (usageRes.ok) {
        const u = await usageRes.json();
        setTenantUsage(u.totals || null);
      }
    } catch {} finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    if (authReady) {
      void loadKeysAndMetrics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, authenticated]);

  const handleConnectApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = inputApiKey.trim();
    if (!candidate) {
      setKeyAuthError('Please enter an API key.');
      return;
    }
    setKeyConnecting(true);
    setKeyAuthError(null);
    setKeySuccessMessage(null);

    try {
      const res = await fetch('/api/registry/domains?limit=1', {
        headers: {
          Authorization: `Bearer ${candidate}`,
          'X-OriginZero-Preview': '1',
        },
      });

      if (res.ok) {
        setConnectedApiKey(candidate);
        setInputApiKey('');
        setKeySuccessMessage('API key connected (held in-memory).');
        setTimeout(() => setKeySuccessMessage(null), 4000);
        await loadKeysAndMetrics(candidate);
      } else {
        const data = await res.json().catch(() => null);
        setKeyAuthError(
          data?.error || `Authentication failed (HTTP ${res.status}). Verify your API key.`
        );
      }
    } catch {
      setKeyAuthError('Network error connecting API key.');
    } finally {
      setKeyConnecting(false);
    }
  };

  const handleDisconnectApiKey = () => {
    setConnectedApiKey(null);
    setInputApiKey('');
    setKeyAuthError(null);
    setKeySuccessMessage(null);
    void loadKeysAndMetrics(authenticated ? 'customer_cookie_session' : null);
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyAuthError(null);
    const token = await getEffectiveToken();
    if (!token) {
      setKeyAuthError('Sign in to your OriginZero account or connect an API key to issue credentials.');
      return;
    }

    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        body: JSON.stringify({ label: newKeyLabel }),
      });
      if (res.ok) {
        const data = await res.json();
        setRawIssuedKey(data.apiKey);
        setNewKeyLabel('Default Pilot Key');
        await loadKeysAndMetrics(token);
      } else {
        const errData = await res.json().catch(() => null);
        setKeyAuthError(errData?.error || `Key creation failed (HTTP ${res.status}).`);
      }
    } catch {
      setKeyAuthError('Network error issuing API key.');
    }
  };

  const handleRevokeServerKey = async (targetTenantId: string, keyId?: string) => {
    const token = await getEffectiveToken();
    if (!token) {
      setKeyAuthError('Authentication required to revoke API keys.');
      return;
    }
    try {
      const endpoint = keyId ? `/api/keys/${encodeURIComponent(keyId)}` : '/api/keys/revoke';
      const res = await fetch(endpoint, {
        method: keyId ? 'DELETE' : 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        ...(keyId ? {} : { body: JSON.stringify({ tenantId: targetTenantId }) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setKeyAuthError(data?.error || `Revocation failed (HTTP ${res.status}).`);
        return;
      }
      setKeySuccessMessage(`Revoked credential for ${keyId || targetTenantId}.`);
      setTimeout(() => setKeySuccessMessage(null), 4000);
      if (connectedTenantId === targetTenantId && connectedAuthMode === 'api_key') {
        handleDisconnectApiKey();
        return;
      }
      await loadKeysAndMetrics(token);
    } catch {
      setKeyAuthError('Network error revoking API key.');
    }
  };

  const handleRunPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    setPgLoading(true);
    setPgError(null);
    const token = await getEffectiveToken();
    if (!token) {
      setPgError('Sign in to your OriginZero account or connect an API key above.');
      setPgLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/retrieve', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        body: JSON.stringify({ url: pgUrl, policy: pgPolicy }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPgError(data.error || 'Retrieval failed.');
        return;
      }
      setPgResult(data);
      void loadKeysAndMetrics(token);
    } catch {
      setPgError('Network error reaching OriginZero backend.');
    } finally {
      setPgLoading(false);
    }
  };

  const handleCopyRawKey = async () => {
    if (!rawIssuedKey) return;
    try {
      await navigator.clipboard.writeText(rawIssuedKey);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {}
  };

  const handleBackupDb = async () => {
    try {
      const token = await getEffectiveToken();
      const res = await fetch('/api/db/backup', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setBackupMessage({
          text: `Snapshot saved: ${data.backupPath.split('/').pop()} (${Math.round(data.sizeBytes / 1024)} KB)`,
          ok: true,
        });
      } else {
        setBackupMessage({ text: 'Snapshot requires admin authorization', ok: false });
      }
    } catch {
      setBackupMessage({ text: 'Snapshot request error', ok: false });
    }
    setTimeout(() => setBackupMessage(null), 5000);
  };

  const tabs: { id: PortalTab; label: string; icon: typeof Key }[] = [
    { id: 'keys', label: serverKeys.length ? `API Keys (${serverKeys.length})` : 'API Keys', icon: Key },
    { id: 'playground', label: 'Playground', icon: Play },
    { id: 'history', label: 'Request History', icon: History },
    { id: 'benchmark', label: 'Benchmarks', icon: BarChart3 },
    { id: 'intelligence', label: 'Source Intelligence', icon: Compass },
    { id: 'docs', label: 'API Reference', icon: BookOpen },
  ];

  return (
    <div className="overflow-hidden rounded-none border border-border bg-card text-foreground shadow-soft">
      {/* Console Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-secondary/80 px-5 py-4 sm:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-mono">
            <h3 className="font-display text-base font-semibold tracking-tight text-foreground">
              OriginZero Live Sandbox
            </h3>
            <span aria-hidden="true">·</span>
            <span>SQLite Runtime</span>
            {dbHealth && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-foreground">
                  <Database className="size-3 text-brand-accent" aria-hidden="true" />
                  {Math.round(dbHealth.sizeBytes / 1024)} KB
                </span>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Test live URLs, inspect SQLite request logs, or sign into your customer workspace console.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {backupMessage && (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-none border px-2.5 py-1 text-xs font-mono',
                backupMessage.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              )}
            >
              {backupMessage.ok ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <AlertCircle className="size-3.5" />
              )}
              <span>{backupMessage.text}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleBackupDb}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-none border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary whitespace-nowrap shrink-0 cursor-pointer"
          >
            Snapshot DB
          </button>

          {authReady && authenticated && user ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground">
                <UserIcon className="size-3.5 text-brand-accent" />
                <span className="max-w-[160px] truncate text-foreground">{user.email}</span>
              </span>
              <button
                type="button"
                onClick={() => navigate('/console')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open Console</span>
                <ArrowRight className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-none border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="size-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-none border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="size-3.5" />
                <span>Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/register')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Create Account</span>
                <ArrowRight className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* API Key In-Memory Connection Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3 text-xs sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <Key className="size-3.5 text-brand-accent" />
          <span className="font-medium text-foreground">Credential Scope:</span>
          {connectedApiKey ? (
            <span className="inline-flex items-center gap-1.5 rounded-none border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-800">
              Connected ({connectedApiKey.slice(0, 10)}...{connectedApiKey.slice(-4)})
            </span>
          ) : authenticated ? (
            <span className="inline-flex items-center rounded-none border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-indigo-800">
              Workspace Session ({activeOrg?.name || 'Customer'})
            </span>
          ) : (
            <span className="inline-flex items-center rounded-none border border-border bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {sessionToken ? 'Preview Session Active' : 'No API Key Connected'}
            </span>
          )}
        </div>

        {connectedApiKey ? (
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground hidden md:inline">Held in-memory only</span>
            <button
              type="button"
              onClick={handleDisconnectApiKey}
              className="inline-flex items-center gap-1 rounded-none border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary cursor-pointer"
            >
              Disconnect Key
            </button>
          </div>
        ) : (
          <form onSubmit={handleConnectApiKey} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              placeholder="Paste oz_live_... or oz_test_..."
              value={inputApiKey}
              onChange={(e) => {
                setInputApiKey(e.target.value);
                if (keyAuthError) setKeyAuthError(null);
              }}
              className="h-9 w-48 sm:w-64 rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
            />
            <button
              type="submit"
              disabled={keyConnecting || !inputApiKey.trim()}
              className="inline-flex h-9 items-center justify-center rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {keyConnecting ? 'Connecting...' : 'Connect'}
            </button>
          </form>
        )}
      </div>

      {keyAuthError && (
        <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs text-red-900">
          <AlertCircle className="size-3.5 shrink-0 text-red-600" />
          <span>{keyAuthError}</span>
        </div>
      )}
      {keySuccessMessage && (
        <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-6 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
          <span>{keySuccessMessage}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto border-b border-border bg-secondary/60 px-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 border-b-2 px-4 py-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer',
                active
                  ? 'border-brand-accent text-foreground bg-card/60'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className={cn('size-3.5', active && 'text-brand-accent')} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Console Body */}
      <div className="p-5 sm:p-8">
        {/* TAB 1: KEYS */}
        {activeTab === 'keys' && (
          <div className="space-y-6">
            {!authenticated && (
              <div className="flex flex-col items-start justify-between gap-4 rounded-none border border-indigo-200/80 bg-indigo-50/40 p-4 sm:flex-row sm:items-center">
                <div>
                  <h4 className="text-sm font-semibold text-foreground">
                    Provision a Dedicated Customer Workspace
                  </h4>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Create an isolated organization account to manage projects, Test/Live API keys, usage quotas, and audit logs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Create Customer Account</span>
                  <ArrowRight className="size-3.5" />
                </button>
              </div>
            )}

            <div className="rounded-none border border-border bg-card p-6 shadow-subtle">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-base font-semibold text-foreground">
                  Generate Developer API Key
                </h4>
                {serverAuthPolicy && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {serverAuthPolicy.requireApiKey
                      ? 'Production Auth · Session or API Key Required'
                      : serverAuthPolicy.adminConfigured
                        ? 'Authenticated Key Minting'
                        : 'Preview Mode'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                API keys authenticate agent requests, enforce rate limits, and isolate cache/usage per tenant in SQLite.
              </p>

              <form onSubmit={handleCreateKey} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <input
                  type="text"
                  required
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="Key label (e.g. Production RAG Agent)"
                  className="min-h-[44px] flex-1 rounded-none border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create API Key
                </button>
              </form>

              {rawIssuedKey && (
                <div className="mt-5 rounded-none border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-emerald-950">
                      Save this credential immediately — it will not be displayed again.
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRawKey}
                      className="inline-flex items-center gap-1.5 rounded-none border border-emerald-300 bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-emerald-50 cursor-pointer"
                    >
                      {copiedKey ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                      <span>{copiedKey ? 'Copied' : 'Copy Key'}</span>
                    </button>
                  </div>
                  <div className="mt-2.5 select-all break-all rounded-none border border-slate-800 bg-[#0B0F19] p-3 font-mono text-xs text-emerald-300">
                    {rawIssuedKey}
                  </div>
                </div>
              )}
            </div>

            {tenantUsage && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs">
                <div className="rounded-none border border-border bg-card p-4 shadow-subtle">
                  <span className="text-muted-foreground">Tenant Requests</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.requestsCount}
                  </div>
                </div>
                <div className="rounded-none border border-border bg-card p-4 shadow-subtle">
                  <span className="text-muted-foreground">GHOST Cache Hits</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-emerald-600">
                    {tenantUsage.cacheHitsCount}
                  </div>
                </div>
                <div className="rounded-none border border-border bg-card p-4 shadow-subtle">
                  <span className="text-muted-foreground">Usage Cost Units</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.costUnitsSum.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-none border border-border bg-card p-4 shadow-subtle">
                  <span className="text-muted-foreground">Failed Calls</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.failedCount}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-none border border-border bg-card p-6 shadow-subtle">
              <h4 className="font-display text-base font-semibold text-foreground">
                Active Tenant Keys
              </h4>
              {loadingKeys ? (
                <p className="mt-3 font-mono text-xs text-muted-foreground">Loading keys...</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-border text-muted-foreground uppercase">
                      <tr>
                        <th className="pb-3 font-medium">Prefix</th>
                        <th className="pb-3 font-medium">Label</th>
                        <th className="pb-3 font-medium">Env</th>
                        <th className="pb-3 font-medium">Last Used</th>
                        <th className="pb-3 font-medium">Status</th>
                        <th className="pb-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-foreground">
                      {sessionToken && !connectedApiKey && !authenticated && (
                        <tr>
                          <td className="py-3 text-muted-foreground">oz_sess_...</td>
                          <td className="py-3">Interactive Studio Pilot</td>
                          <td className="py-3 text-muted-foreground">preview</td>
                          <td className="py-3 text-muted-foreground">Session active</td>
                          <td className="py-3">
                            <span className="inline-flex items-center rounded-none border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              active
                            </span>
                          </td>
                          <td className="py-3 text-right text-muted-foreground">Default</td>
                        </tr>
                      )}
                      {serverKeys.map((k) => (
                        <tr key={k.keyId || `${k.tenantId}-${k.createdAt}`} className="transition-colors hover:bg-secondary/50">
                          <td className="py-3 text-foreground">{k.keyPrefix || 'oz_***'}</td>
                          <td className="py-3 font-sans font-medium">{k.label}</td>
                          <td className="py-3 text-muted-foreground">{k.environment || 'production'}</td>
                          <td className="py-3 text-muted-foreground">
                            {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                          </td>
                          <td className="py-3">
                            <span
                              className={cn(
                                'inline-flex items-center rounded-none border px-2 py-0.5 text-[11px] font-medium',
                                k.isRevoked
                                  ? 'border-border bg-secondary text-muted-foreground'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              )}
                            >
                              {k.isRevoked ? 'revoked' : 'active'}
                            </span>
                          </td>
                          <td className="py-3 text-right">
                            {k.isAdmin ? (
                              <span className="text-muted-foreground">Admin</span>
                            ) : !k.isRevoked ? (
                              <button
                                type="button"
                                onClick={() => void handleRevokeServerKey(k.tenantId, k.keyId)}
                                className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline cursor-pointer"
                              >
                                <Trash2 className="size-3" />
                                <span>Revoke</span>
                              </button>
                            ) : (
                              <span className="text-muted-foreground">Revoked</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {!sessionToken && !authenticated && serverKeys.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-muted-foreground">
                            Sign in or connect an API key above to inspect tenant credentials.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: PLAYGROUND */}
        {activeTab === 'playground' && (
          <div className="space-y-6">
            <div className="rounded-none border border-border bg-card p-6 shadow-subtle">
              <form onSubmit={handleRunPlayground} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-7">
                    <label
                      htmlFor="pg-url"
                      className="mb-1.5 block font-mono text-xs text-muted-foreground"
                    >
                      Target URL or Feed
                    </label>
                    <input
                      id="pg-url"
                      type="url"
                      required
                      value={pgUrl}
                      onChange={(e) => setPgUrl(e.target.value)}
                      placeholder="https://example.com/article"
                      className="min-h-[44px] w-full rounded-none border border-border bg-card px-4 py-2.5 font-mono text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                    />
                  </div>

                  <div className="lg:col-span-5">
                    <label
                      htmlFor="pg-policy"
                      className="mb-1.5 block font-mono text-xs text-muted-foreground"
                    >
                      Routing Policy
                    </label>
                    <select
                      id="pg-policy"
                      value={pgPolicy}
                      onChange={(e) => setPgPolicy(e.target.value)}
                      className="min-h-[44px] w-full rounded-none border border-border bg-card px-3.5 py-2.5 font-mono text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                    >
                      <option value="balanced">Balanced (Adaptive Auto)</option>
                      <option value="lowest_cost">Lowest Cost (No Chromium)</option>
                      <option value="lowest_latency">Lowest Latency (Edge Cache)</option>
                      <option value="max_freshness">Max Freshness (Bypass Cache)</option>
                    </select>
                  </div>
                </div>

                {pgError && (
                  <p role="alert" className="rounded-none border border-red-200 bg-red-50 px-3 py-2 font-mono text-xs text-red-800">
                    {pgError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={pgLoading}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
                >
                  {pgLoading ? (
                    <RefreshCw className="size-4 animate-spin" />
                  ) : (
                    <Play className="size-4" />
                  )}
                  <span>{pgLoading ? 'Executing Retrieval...' : 'Execute Retrieval'}</span>
                </button>
              </form>
            </div>

            {pgResult && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-none border border-border bg-card p-6 shadow-subtle">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <h4 className="font-display text-sm font-semibold text-foreground">
                      Extracted Markdown
                    </h4>
                    <TierBadge label={pgResult.selectedTier || pgResult.selectedLayer || 'OriginZero'} />
                  </div>
                  <pre className="mt-4 max-h-96 overflow-y-auto rounded-none border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {pgResult.markdown}
                  </pre>
                </div>

                <div className="space-y-4 rounded-none border border-border bg-card p-6 shadow-subtle">
                  <h4 className="border-b border-border pb-3 font-display text-sm font-semibold text-foreground">
                    Routing Diagnostics
                  </h4>
                  <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                    <div className="rounded-none border border-border bg-secondary p-3.5">
                      <span className="text-muted-foreground">Latency</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                        {pgResult.latencyMs} ms
                      </div>
                    </div>
                    <div className="rounded-none border border-border bg-secondary p-3.5">
                      <span className="text-muted-foreground">Quality Score</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                        {pgResult.qualityScore} / 100
                      </div>
                    </div>
                    <div className="rounded-none border border-border bg-secondary p-3.5">
                      <span className="text-muted-foreground">Cache Status</span>
                      <div className="mt-1 text-sm font-semibold text-foreground">
                        {pgResult.cacheStatus}
                      </div>
                    </div>
                    <div className="rounded-none border border-border bg-secondary p-3.5">
                      <span className="text-muted-foreground">Estimated Cost</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                        {pgResult.estimatedCostPer1k || '$0.28 / 1k'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-none border border-border bg-secondary p-4 font-mono text-xs">
                    <span className="font-semibold text-foreground">Decision Trace</span>
                    <p className="mt-1 leading-relaxed text-muted-foreground">{pgResult.reason}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: HISTORY */}
        {activeTab === 'history' && (
          <div className="rounded-none border border-border bg-card p-6 shadow-subtle">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-display text-base font-semibold text-foreground">
                  Request Audit Trail
                </h4>
                <p className="text-xs text-muted-foreground">
                  Persisted per tenant in SQLite. Open your full SaaS console for trace drawers and search filters.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-3 font-medium">Request ID</th>
                    <th className="pb-3 font-medium">Target URL</th>
                    <th className="pb-3 font-medium">Layer</th>
                    <th className="pb-3 font-medium">Cache</th>
                    <th className="pb-3 font-medium">Latency</th>
                    <th className="pb-3 font-medium">Score</th>
                    <th className="pb-3 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {historyItems.map((item) => (
                    <tr key={item.requestId} className="transition-colors hover:bg-secondary/50">
                      <td className="py-3 text-muted-foreground">{item.requestId}</td>
                      <td className="max-w-[220px] truncate py-3 font-sans font-medium">{item.url}</td>
                      <td className="py-3">
                        <TierBadge label={item.layer} />
                      </td>
                      <td className="py-3 text-muted-foreground">{item.cacheStatus}</td>
                      <td className="py-3 tabular-nums">{item.latencyMs} ms</td>
                      <td className="py-3 tabular-nums text-foreground">{item.qualityScore}/100</td>
                      <td className="py-3 text-right tabular-nums text-muted-foreground">
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}

                  {historyItems.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-muted-foreground">
                        No requests recorded yet. Execute a URL in the Playground tab to generate audit logs.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: BENCHMARKS */}
        {activeTab === 'benchmark' && (
          <BenchmarkDashboard getHeaders={getHeaders} initSession={getEffectiveToken} />
        )}

        {/* TAB 5: SOURCE INTELLIGENCE */}
        {activeTab === 'intelligence' && (
          <SourceIntelligencePanel
            initSession={getEffectiveToken}
            getHeaders={getHeaders}
            connectedApiKey={connectedApiKey}
          />
        )}

        {/* TAB 6: API REFERENCE */}
        {activeTab === 'docs' && (
          <div className="rounded-none border border-border bg-card p-6 shadow-subtle space-y-4">
            <h4 className="font-display text-base font-semibold text-foreground">
              REST API Quick Reference
            </h4>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Pass any target URL and routing policy to the unified endpoint. OriginZero handles cache checks, DNS pinning, semantic Markdown extraction, and browser fallback automatically.
            </p>
            <pre className="overflow-x-auto rounded-none border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs leading-relaxed text-slate-100">
              {`POST /api/retrieve HTTP/1.1
Authorization: Bearer oz_live_your_key_here
Content-Type: application/json

{
  "url": "https://example.com/blog/ai-agents",
  "policy": "balanced"
}`}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
