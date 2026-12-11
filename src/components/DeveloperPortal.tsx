import { useState, useEffect } from 'react';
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
  LogIn,
  LogOut,
  Trash2,
  User as UserIcon,
  Compass,
} from 'lucide-react';
import { useFirebase } from '@/src/firebase/FirebaseContext';
import { SourceIntelligencePanel } from '@/src/components/SourceIntelligencePanel';
import { BenchmarkDashboard } from '@/src/components/BenchmarkDashboard';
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
  tenantId: string;
  keyPrefix: string | null;
  label: string;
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
    user,
    authReady,
    signInWithGoogle,
    signOut,
    apiKeys: fbKeys,
    retrievals: fbRetrievals,
    createApiKeyInFirestore,
    revokeApiKeyInFirestore,
    saveRetrievalToFirestore,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<PortalTab>('keys');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [serverAuthPolicy, setServerAuthPolicy] = useState<{
    requireApiKey: boolean;
    adminConfigured: boolean;
    liveStatus: string;
  } | null>(null);

  // In-memory connected API key authentication (never written to localStorage/sessionStorage/cookies)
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

  // Benchmark state
  const [benchUrl, setBenchUrl] = useState('https://docs.stripe.com/api');
  const [benchLoading, setBenchLoading] = useState(false);
  const [benchResults, setBenchResults] = useState<any>(null);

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

  const initSession = async () => {
    if (sessionToken) return sessionToken;
    const policy = serverAuthPolicy ?? (await fetchServerAuthPolicy());
    if (policy?.requireApiKey) {
      return null;
    }
    try {
      const res = await fetch('/api/auth/session', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.token) {
          setSessionToken(data.token);
          return data.token;
        }
      }
    } catch {}
    return null;
  };

  const getEffectiveToken = async (): Promise<string | null> => {
    if (connectedApiKey) return connectedApiKey;
    return await initSession();
  };

  const getHeaders = (tokenOverride?: string | null) => {
    const activeToken = tokenOverride ?? connectedApiKey ?? sessionToken;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-OriginZero-Preview': '1',
    };
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
    }
    return headers;
  };

  const loadKeysAndMetrics = async (activeKey?: string | null) => {
    setLoadingKeys(true);
    await fetchServerAuthPolicy();
    const token = activeKey !== undefined ? activeKey : (connectedApiKey || (await initSession()));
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
      const [histRes, dbRes, keysRes, usageRes] = await Promise.all([
        fetch('/api/history', { headers: getHeaders(token) }),
        fetch('/api/db/health', { headers: getHeaders(token) }),
        fetch('/api/keys', { headers: getHeaders(token) }),
        fetch('/api/usage', { headers: getHeaders(token) }),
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
        setKeyAuthError(data?.error || `Authentication failed (HTTP ${res.status}). Verify your API key.`);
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
    void loadKeysAndMetrics(null);
  };

  useEffect(() => {
    void loadKeysAndMetrics();
  }, []);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = await getEffectiveToken();
    if (!token) {
      setKeyAuthError('Authentication required to create keys. In production, connect an admin API key above.');
      return;
    }

    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: getHeaders(token),
        body: JSON.stringify({ label: newKeyLabel }),
      });
      if (res.ok) {
        const data = await res.json();
        setRawIssuedKey(data.apiKey);

        if (user) {
          try {
            await createApiKeyInFirestore(newKeyLabel, data.apiKey.substring(0, 14) + '...');
          } catch (fbErr) {
            console.warn('Firestore key sync skipped:', fbErr);
          }
        }

        setNewKeyLabel('Default Pilot Key');
        await loadKeysAndMetrics();
      } else {
        const errData = await res.json().catch(() => null);
        setKeyAuthError(errData?.error || `Key creation failed (HTTP ${res.status}).`);
      }
    } catch {
      setKeyAuthError('Network error issuing API key.');
    }
  };

  const handleRevokeFirebaseKey = async (keyId: string) => {
    try {
      await revokeApiKeyInFirestore(keyId);
    } catch (err) {
      console.error('Failed to revoke Firestore key:', err);
    }
  };

  const handleRevokeServerKey = async (targetTenantId: string) => {
    const token = await getEffectiveToken();
    if (!token) {
      setKeyAuthError('Authentication required to revoke API keys.');
      return;
    }
    try {
      const res = await fetch('/api/keys/revoke', {
        method: 'POST',
        headers: getHeaders(token),
        body: JSON.stringify({ tenantId: targetTenantId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setKeyAuthError(data?.error || `Revocation failed (HTTP ${res.status}).`);
        return;
      }
      setKeySuccessMessage(`Revoked credential for ${targetTenantId}.`);
      setTimeout(() => setKeySuccessMessage(null), 4000);
      if (connectedTenantId === targetTenantId && connectedAuthMode !== 'admin_key') {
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
      setPgError('Authentication required. In production, connect an API key above.');
      setPgLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/retrieve', {
        method: 'POST',
        headers: getHeaders(token),
        body: JSON.stringify({ url: pgUrl, policy: pgPolicy }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPgError(data.error || 'Retrieval failed.');
        return;
      }
      setPgResult(data);

      if (user) {
        try {
          await saveRetrievalToFirestore({
            url: data.url || pgUrl,
            domain: new URL(pgUrl).hostname,
            selectedLayer: data.selectedLayer || 'lite_http',
            policy: pgPolicy,
            latencyMs: data.latencyMs || 100,
            qualityScore: data.qualityScore || 80,
            cacheStatus: data.cacheStatus || 'MISS',
            markdownSummary: (data.markdown || '').substring(0, 500),
          });
        } catch (fbErr) {
          console.warn('Firestore retrieval sync skipped:', fbErr);
        }
      }

      void loadKeysAndMetrics();
    } catch {
      setPgError('Network error reaching OriginZero backend.');
    } finally {
      setPgLoading(false);
    }
  };

  const handleRunBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    setBenchLoading(true);
    const token = await getEffectiveToken();
    if (!token) {
      setBenchLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/benchmark', {
        method: 'POST',
        headers: getHeaders(token),
        body: JSON.stringify({ url: benchUrl }),
      });
      if (res.ok) {
        const data = await res.json();
        setBenchResults(data);
      }
    } catch {} finally {
      setBenchLoading(false);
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
      });
      if (res.ok) {
        const data = await res.json();
        setBackupMessage({
          text: `Snapshot saved: ${data.backupPath.split('/').pop()} (${Math.round(data.sizeBytes / 1024)} KB)`,
          ok: true,
        });
      } else {
        setBackupMessage({ text: 'Backup creation failed', ok: false });
      }
    } catch {
      setBackupMessage({ text: 'Backup request error', ok: false });
    }
    setTimeout(() => setBackupMessage(null), 5000);
  };

  const tabs: { id: PortalTab; label: string; icon: typeof Key }[] = [
    { id: 'keys', label: fbKeys.length ? `API Keys (${fbKeys.length})` : 'API Keys', icon: Key },
    { id: 'playground', label: 'Playground', icon: Play },
    { id: 'history', label: 'Request History', icon: History },
    { id: 'benchmark', label: 'Benchmarks', icon: BarChart3 },
    { id: 'intelligence', label: 'Source Intelligence', icon: Compass },
    { id: 'docs', label: 'API Reference', icon: BookOpen },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
      {/* Console Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-muted/40 px-6 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-mono">
            <h3 className="font-display text-base font-semibold tracking-tight text-foreground">
              OriginZero Console
            </h3>
            <span aria-hidden="true">·</span>
            <span>Live Backend</span>
            {dbHealth && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-foreground">
                  <Database className="size-3 text-primary" aria-hidden="true" />
                  SQLite {Math.round(dbHealth.sizeBytes / 1024)} KB
                </span>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Manage credentials, execute live retrievals, inspect SQLite and Firestore logs, and benchmark engines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {backupMessage && (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-xs font-mono',
                backupMessage.ok ? 'text-success' : 'text-destructive'
              )}
            >
              {backupMessage.ok ? <CheckCircle2 className="size-3.5" /> : <AlertCircle className="size-3.5" />}
              <span>{backupMessage.text}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleBackupDb}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted whitespace-nowrap shrink-0 cursor-pointer"
          >
            Snapshot DB
          </button>

          {authReady && user ? (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="size-4 rounded-full" />
                ) : (
                  <UserIcon className="size-3.5 text-primary" />
                )}
                <span className="max-w-[140px] truncate">{user.email}</span>
              </span>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="size-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="size-3.5" />
              <span>Google Sign-In</span>
            </button>
          )}
        </div>
      </div>

      {/* API Key In-Memory Connection Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background/80 px-6 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <Key className="size-3.5 text-primary" />
          <span className="font-medium text-foreground">API Key Authentication:</span>
          {connectedApiKey ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-500 border border-emerald-500/20">
              <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Connected ({connectedApiKey.slice(0, 10)}...{connectedApiKey.slice(-4)})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {sessionToken ? 'Browser Session Active' : 'No API Key Connected'}
            </span>
          )}
        </div>

        {connectedApiKey ? (
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground hidden md:inline">In-memory credential</span>
            <button
              type="button"
              onClick={handleDisconnectApiKey}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
            >
              Disconnect Key
            </button>
          </div>
        ) : (
          <form onSubmit={handleConnectApiKey} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              placeholder="Paste oz_live_... key"
              value={inputApiKey}
              onChange={(e) => {
                setInputApiKey(e.target.value);
                if (keyAuthError) setKeyAuthError(null);
              }}
              className="h-7 w-48 sm:w-64 rounded-md border border-input bg-card px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={keyConnecting || !inputApiKey.trim()}
              className="inline-flex h-7 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {keyConnecting ? 'Connecting...' : 'Connect'}
            </button>
          </form>
        )}
      </div>
      {keyAuthError && (
        <div className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/10 px-6 py-2 text-xs text-destructive">
          <AlertCircle className="size-3.5 shrink-0" />
          <span>{keyAuthError}</span>
        </div>
      )}
      {keySuccessMessage && (
        <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-6 py-2 text-xs text-emerald-500">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>{keySuccessMessage}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto border-b border-border bg-muted/20 px-4">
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
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className={cn('size-3.5', active && 'text-primary')} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Console Body */}
      <div className="p-6 sm:p-8">
        {/* TAB 1: KEYS */}
        {activeTab === 'keys' && (
          <div className="space-y-6">
            {!user && (
              <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-border bg-muted/40 p-4 sm:flex-row sm:items-center">
                <div>
                  <h4 className="text-sm font-semibold text-foreground">Cloud Sync with Firebase Firestore</h4>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Sign in with Google to synchronize generated API keys and retrieval audit logs across sessions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogIn className="size-3.5 text-primary" />
                  <span>Connect Google Account</span>
                </button>
              </div>
            )}

            <div className="rounded-xl border border-border bg-background/60 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-base font-semibold text-foreground">Generate Developer API Key</h4>
                {serverAuthPolicy && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {serverAuthPolicy.requireApiKey
                      ? serverAuthPolicy.adminConfigured
                        ? 'Production Auth · Admin Key Required to Mint'
                        : 'Production Auth · Admin Key Unconfigured'
                      : serverAuthPolicy.adminConfigured
                        ? 'Admin Key Required to Mint'
                        : 'Preview Mode'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                API keys authenticate agent requests, enforce rate limits, and isolate cache/usage per tenant.
                {user ? ' Synced automatically to Firebase Firestore.' : ''}
              </p>

              <form onSubmit={handleCreateKey} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <input
                  type="text"
                  required
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="Key label (e.g. Production RAG Agent)"
                  className="flex-1 rounded-xl border border-input bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create API Key
                </button>
              </form>

              {rawIssuedKey && (
                <div className="mt-5 rounded-xl border border-primary/40 bg-accent/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      Save this credential immediately — it will not be displayed again.
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRawKey}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted cursor-pointer"
                    >
                      {copiedKey ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                      <span>{copiedKey ? 'Copied' : 'Copy Key'}</span>
                    </button>
                  </div>
                  <div className="mt-2.5 select-all rounded-lg border border-border bg-card p-3 font-mono text-xs text-foreground">
                    {rawIssuedKey}
                  </div>
                </div>
              )}
            </div>

            {tenantUsage && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs">
                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <span className="text-muted-foreground">Tenant Requests</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.requestsCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <span className="text-muted-foreground">GHOST Cache Hits</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-primary">
                    {tenantUsage.cacheHitsCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <span className="text-muted-foreground">Usage Cost Units</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.costUnitsSum.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <span className="text-muted-foreground">Failed Calls</span>
                  <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                    {tenantUsage.failedCount}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-border bg-background/60 p-6">
              <h4 className="font-display text-base font-semibold text-foreground">Active Tenant Keys</h4>
              {loadingKeys ? (
                <p className="mt-3 font-mono text-xs text-muted-foreground">Loading keys...</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-border text-muted-foreground uppercase">
                      <tr>
                        <th className="pb-3 font-medium">Key Identifier</th>
                        <th className="pb-3 font-medium">Prefix</th>
                        <th className="pb-3 font-medium">Label</th>
                        <th className="pb-3 font-medium">Last Used</th>
                        <th className="pb-3 font-medium">Status</th>
                        <th className="pb-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-foreground">
                      {sessionToken && !connectedApiKey && (
                        <tr>
                          <td className="py-3 text-primary">preview:session</td>
                          <td className="py-3 text-muted-foreground">oz_sess_...</td>
                          <td className="py-3">Interactive Studio Pilot</td>
                          <td className="py-3 text-muted-foreground">Session active</td>
                          <td className="py-3 text-success font-medium">Active</td>
                          <td className="py-3 text-right text-muted-foreground">Default</td>
                        </tr>
                      )}
                      {serverKeys.map((k) => (
                        <tr key={`${k.tenantId}-${k.createdAt}`}>
                          <td className="py-3 text-primary">{k.tenantId}</td>
                          <td className="py-3 text-muted-foreground">{k.keyPrefix || 'oz_***'}</td>
                          <td className="py-3">{k.label}</td>
                          <td className="py-3 text-muted-foreground">
                            {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                          </td>
                          <td className={cn('py-3 font-medium', k.isRevoked ? 'text-destructive' : 'text-success')}>
                            {k.isRevoked ? 'revoked' : 'active'}
                          </td>
                          <td className="py-3 text-right">
                            {k.isAdmin ? (
                              <span className="text-muted-foreground">Admin</span>
                            ) : !k.isRevoked ? (
                              <button
                                type="button"
                                onClick={() => handleRevokeServerKey(k.tenantId)}
                                className="inline-flex items-center gap-1 text-xs text-destructive hover:underline cursor-pointer"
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
                      {fbKeys.map((k) => (
                        <tr key={k.keyId}>
                          <td className="py-3 text-primary">{k.keyId}</td>
                          <td className="py-3 text-muted-foreground">{k.prefix || 'oz_***'}</td>
                          <td className="py-3">{k.label}</td>
                          <td className="py-3 text-muted-foreground">Firestore Cloud</td>
                          <td className={cn('py-3 font-medium', k.status === 'active' ? 'text-success' : 'text-destructive')}>
                            {k.status}
                          </td>
                          <td className="py-3 text-right">
                            {k.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() => handleRevokeFirebaseKey(k.keyId)}
                                className="inline-flex items-center gap-1 text-xs text-destructive hover:underline cursor-pointer"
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
                      {!sessionToken && serverKeys.length === 0 && fbKeys.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-muted-foreground">
                            Connect an API key above to inspect tenant credentials and usage.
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
            <div className="rounded-xl border border-border bg-background/60 p-6">
              <form onSubmit={handleRunPlayground} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-7">
                    <label htmlFor="pg-url" className="mb-1.5 block font-mono text-xs text-muted-foreground">
                      Target URL or Feed
                    </label>
                    <input
                      id="pg-url"
                      type="url"
                      required
                      value={pgUrl}
                      onChange={(e) => setPgUrl(e.target.value)}
                      placeholder="https://example.com/article"
                      className="w-full rounded-xl border border-input bg-card px-4 py-2.5 font-mono text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                    />
                  </div>

                  <div className="lg:col-span-5">
                    <label htmlFor="pg-policy" className="mb-1.5 block font-mono text-xs text-muted-foreground">
                      Routing Policy
                    </label>
                    <select
                      id="pg-policy"
                      value={pgPolicy}
                      onChange={(e) => setPgPolicy(e.target.value)}
                      className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 font-mono text-sm text-foreground focus:border-primary focus:outline-none"
                    >
                      <option value="balanced">Balanced (Adaptive Auto)</option>
                      <option value="lowest_cost">Lowest Cost (No Chromium)</option>
                      <option value="lowest_latency">Lowest Latency (Edge Cache)</option>
                      <option value="max_freshness">Max Freshness (Bypass Cache)</option>
                    </select>
                  </div>
                </div>

                {pgError && (
                  <p role="alert" className="font-mono text-xs text-destructive">
                    {pgError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={pgLoading}
                  className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
                >
                  {pgLoading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
                  <span>{pgLoading ? 'Executing Retrieval...' : 'Execute Retrieval'}</span>
                </button>
              </form>
            </div>

            {pgResult && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-border bg-background/60 p-6">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <h4 className="font-display text-sm font-semibold text-foreground">Extracted Markdown</h4>
                    <span className="font-mono text-xs text-primary">
                      {pgResult.selectedTier || pgResult.selectedLayer || 'OriginZero'}
                    </span>
                  </div>
                  <pre className="mt-4 max-h-96 overflow-y-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap">
                    {pgResult.markdown}
                  </pre>
                </div>

                <div className="space-y-4 rounded-xl border border-border bg-background/60 p-6">
                  <h4 className="border-b border-border pb-3 font-display text-sm font-semibold text-foreground">
                    Routing Diagnostics
                  </h4>
                  <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                    <div className="rounded-xl border border-border bg-card p-3.5">
                      <span className="text-muted-foreground">Latency</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                        {pgResult.latencyMs} ms
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-3.5">
                      <span className="text-muted-foreground">Quality Score</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-primary">
                        {pgResult.qualityScore} / 100
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-3.5">
                      <span className="text-muted-foreground">Cache Status</span>
                      <div className="mt-1 text-sm font-semibold text-foreground">{pgResult.cacheStatus}</div>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-3.5">
                      <span className="text-muted-foreground">Estimated Cost</span>
                      <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                        {pgResult.estimatedCostPer1k || '$0.28 / 1k'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-card p-4 font-mono text-xs">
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
          <div className="rounded-xl border border-border bg-background/60 p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-display text-base font-semibold text-foreground">Request Audit Trail</h4>
                <p className="text-xs text-muted-foreground">
                  Persisted in SQLite and synchronized with Firebase Firestore when authenticated.
                </p>
              </div>
              {user && (
                <span className="font-mono text-xs text-primary">
                  Firestore synced · {fbRetrievals.length} records
                </span>
              )}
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
                  {fbRetrievals.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 text-primary">{item.id}</td>
                      <td className="max-w-[220px] truncate py-3">{item.url}</td>
                      <td className="py-3 font-medium">{item.selectedLayer}</td>
                      <td className="py-3 text-muted-foreground">{item.cacheStatus}</td>
                      <td className="py-3 tabular-nums">{item.latencyMs} ms</td>
                      <td className="py-3 tabular-nums text-primary">{item.qualityScore}/100</td>
                      <td className="py-3 text-right tabular-nums text-muted-foreground">
                        {new Date(item.createdAt).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}

                  {historyItems.map((item) => (
                    <tr key={item.requestId}>
                      <td className="py-3 text-muted-foreground">{item.requestId}</td>
                      <td className="max-w-[220px] truncate py-3">{item.url}</td>
                      <td className="py-3 font-medium">{item.layer}</td>
                      <td className="py-3 text-muted-foreground">{item.cacheStatus}</td>
                      <td className="py-3 tabular-nums">{item.latencyMs} ms</td>
                      <td className="py-3 tabular-nums text-primary">{item.qualityScore}/100</td>
                      <td className="py-3 text-right tabular-nums text-muted-foreground">
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}

                  {historyItems.length === 0 && fbRetrievals.length === 0 && (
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
          <BenchmarkDashboard
            getHeaders={getHeaders}
            initSession={getEffectiveToken}
          />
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
          <div className="rounded-xl border border-border bg-background/60 p-6 space-y-4">
            <h4 className="font-display text-base font-semibold text-foreground">REST API Quick Reference</h4>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Pass any target URL and routing policy to the unified endpoint. OriginZero handles cache checks, DNS pinning, semantic Markdown extraction, and browser fallback automatically.
            </p>
            <pre className="overflow-x-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed text-foreground">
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
