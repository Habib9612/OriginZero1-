import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { useFirebase } from '@/src/components/FirebaseProvider';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { firebaseProjectInfo } from '@/src/lib/firebase';
import { ensureUserProfileInFirestore } from '@/src/lib/firestoreSync';
import {
  DEFAULT_STUDIO_CAPABILITIES,
  fetchStudioCapabilities,
  type StudioCapabilities,
} from '@/src/lib/studioCapabilities';

interface SettingsResponse {
  user: {
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
    createdAt: string;
  } | null;
  organization: {
    orgId: string;
    name: string;
    slug: string;
    createdAt: string;
  } | null;
  orgRole?: string;
  currentSessionId: string | null;
  securitySummary?: {
    passwordHashing: string;
    sessionCookieHttpOnly: boolean;
    csrfProtected: boolean;
    apiKeyHashing: string;
    emailVerified: boolean;
  };
  sessions: Array<{
    sessionId: string;
    userAgent: string | null;
    deviceLabel?: string;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    auditId: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    createdAt: string;
  }>;
}

export function SettingsSection() {
  const { refreshAuth, logout } = useCustomerAuth();
  const {
    user: firebaseUser,
    connected: firebaseConnected,
    signingIn: firebaseSigningIn,
    syncing: firebaseSyncing,
    lastSyncedAt,
    lastUpdatedCount,
    syncError: firebaseSyncError,
    snapshot: firebaseSnapshot,
    connectGoogleAccount,
    disconnectGoogleAccount,
    refreshFromFirebase,
    syncAllToFirebase,
  } = useFirebase();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [capabilities, setCapabilities] = useState<StudioCapabilities>(DEFAULT_STUDIO_CAPABILITIES);
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [saving, setSaving] = useState(false);

  // Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [changingPwd, setChangingPwd] = useState(false);

  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Beta Feedback state
  const [fbCategory, setFbCategory] = useState<'bug' | 'extraction' | 'feature' | 'integration'>('extraction');
  const [fbMessage, setFbMessage] = useState('');
  const [fbUrl, setFbUrl] = useState('');
  const [submittingFb, setSubmittingFb] = useState(false);
  const [fbSuccess, setFbSuccess] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiRequest<SettingsResponse>('/api/settings');
      setData(res);
      if (res.user) setName(res.user.name);
      if (res.organization) setOrgName(res.organization.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    }
  }, []);

  useEffect(() => {
    void loadSettings();
    void fetchStudioCapabilities().then(setCapabilities);
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setError(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: { name, organizationName: orgName },
      });
      if (firebaseUser?.emailVerified) {
        await ensureUserProfileInFirestore(firebaseUser, { displayName: name });
      }
      await refreshAuth();
      await loadSettings();
      setMsg('Workspace settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setChangingPwd(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMsg('Password updated cleanly. All other active sessions have been revoked.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setChangingPwd(false);
    }
  };

  const handleResendVerification = async () => {
    setMsg(null);
    setError(null);
    try {
      const res = await apiRequest<{ sent: boolean; alreadyVerified?: boolean }>(
        '/api/auth/resend-verification',
        { method: 'POST' }
      );
      setMsg(
        res.alreadyVerified
          ? 'Email is already verified.'
          : res.sent
            ? 'Verification email dispatched via Resend.'
            : 'Verification token generated (email delivery requires RESEND_API_KEY configuration).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification.');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setMsg(null);
    setError(null);
    try {
      await apiRequest(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
      setMsg(`Session ${sessionId} revoked.`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke session.');
    }
  };

  const handleRevokeOthers = async () => {
    setMsg(null);
    setError(null);
    try {
      const res = await apiRequest<{ revokedCount: number }>('/api/auth/sessions/revoke-all', {
        method: 'POST',
        body: { keepCurrent: true },
      });
      setMsg(`Revoked ${res.revokedCount} other session(s).`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke sessions.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Workspace Settings
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Manage profile identity, organization workspace role, password security, active browser sessions, and audit history.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void logout()}
          className="min-h-[38px] rounded-none cursor-pointer"
        >
          <LogOut className="size-3.5" />
          <span>Sign Out</span>
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900"
        >
          {error}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-none border border-emerald-200 bg-emerald-50/80 p-4 text-xs text-emerald-950">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
          <span>{msg}</span>
        </div>
      )}

      {/* Firebase Cloud Sync & Existing Data */}
      <div className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
              <Cloud className="size-4 text-brand-accent" />
              <span>Firebase Cloud Sync</span>
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Project <span className="font-mono">{firebaseProjectInfo.projectId}</span> · Database{' '}
              <span className="font-mono">{firebaseProjectInfo.firestoreDatabaseId}</span>
            </p>
          </div>
          <span
            className={`rounded-none px-2.5 py-1 font-mono text-[11px] font-medium ${
              firebaseConnected === true
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                : firebaseConnected === false
                  ? 'border border-red-200 bg-red-50 text-red-700'
                  : 'border border-border bg-secondary text-muted-foreground'
            }`}
          >
            {firebaseConnected === true
              ? 'Firestore Connected'
              : firebaseConnected === false
                ? 'Firestore Offline'
                : 'Checking Firestore...'}
          </span>
        </div>

        {firebaseSyncError && (
          <div role="alert" className="rounded-none border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
            {firebaseSyncError}
          </div>
        )}

        {!firebaseUser ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-none bg-secondary/50 p-4">
            <div className="text-xs text-muted-foreground">
              Connect your Google account to load existing Firestore records and push workspace updates to Firebase.
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={firebaseSigningIn}
              onClick={() => void connectGoogleAccount()}
              className="min-h-[38px] rounded-none cursor-pointer"
            >
              {firebaseSigningIn ? <RefreshCw className="size-3.5 animate-spin" /> : <Cloud className="size-3.5" />}
              <span>{firebaseSigningIn ? 'Connecting...' : 'Connect Google Account'}</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-none bg-secondary/50 p-4">
              <div className="text-xs">
                <div className="font-medium text-foreground">
                  Signed in as <span className="font-mono">{firebaseUser.email}</span>
                  {firebaseUser.emailVerified ? ' (verified)' : ' (unverified)'}
                </div>
                {lastSyncedAt && (
                  <div className="mt-0.5 text-muted-foreground">
                    Last updated {new Date(lastSyncedAt).toLocaleString()}
                    {lastUpdatedCount !== null ? ` · ${lastUpdatedCount} record(s) written` : ''}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={firebaseSyncing || !firebaseUser.emailVerified}
                  onClick={async () => {
                    const summary = await syncAllToFirebase();
                    if (summary) {
                      setMsg(`Updated Firebase: ${summary.updatedCount} change(s) pushed.`);
                    }
                  }}
                  className="min-h-[36px] rounded-none cursor-pointer"
                >
                  {firebaseSyncing ? <RefreshCw className="size-3.5 animate-spin" /> : <Cloud className="size-3.5" />}
                  <span>{firebaseSyncing ? 'Updating...' : 'Update All in Firebase'}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={firebaseSyncing || !firebaseUser.emailVerified}
                  onClick={() => void refreshFromFirebase()}
                  className="min-h-[36px] rounded-none cursor-pointer"
                >
                  <RefreshCw className="size-3.5" />
                  <span>Reload</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void disconnectGoogleAccount()}
                  className="min-h-[36px] rounded-none cursor-pointer"
                >
                  <LogOut className="size-3.5" />
                  <span>Disconnect</span>
                </Button>
              </div>
            </div>

            {firebaseSnapshot && (
              <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Projects', count: firebaseSnapshot.projects.length },
                  { label: 'API Keys', count: firebaseSnapshot.apiKeys.length },
                  { label: 'Retrievals', count: firebaseSnapshot.retrievals.length },
                  { label: 'Spaces', count: firebaseSnapshot.spaces.length },
                  { label: 'Datasets', count: firebaseSnapshot.datasets.length },
                  { label: 'Connectors', count: firebaseSnapshot.connectors.length },
                ].map((item) => (
                  <div key={item.label} className="rounded-none bg-secondary/65 p-3">
                    <div className="text-muted-foreground">{item.label}</div>
                    <div className="mt-1 text-base font-semibold text-foreground tabular-nums">
                      {item.count}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Profile, Organization & Password */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSave}
          className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Account &amp; Workspace
            </h3>
            {data?.orgRole && (
              <span className="rounded-none border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium uppercase text-indigo-700">
                Role: {data.orgRole}
              </span>
            )}
          </div>
          <div>
            <label htmlFor="set-name" className="mb-1.5 block text-xs font-medium text-foreground">
              Full Name
            </label>
            <input
              id="set-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label htmlFor="set-org" className="mb-1.5 block text-xs font-medium text-foreground">
              Workspace Name
            </label>
            <input
              id="set-org"
              type="text"
              required
              minLength={2}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
            />
          </div>
          {data?.organization && (
            <div className="font-mono text-[11px] text-muted-foreground">
              Tenant / Org ID: {data.organization.orgId}
            </div>
          )}
          {capabilities.noProviderMode && (
            <div
              className="inline-flex items-center gap-1.5 rounded-none border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
              title={
                capabilities.degradedFeatures.length > 0
                  ? `Degraded features: ${capabilities.degradedFeatures.join('; ')}`
                  : 'Running without external frontier providers.'
              }
            >
              <Shield className="size-3.5" />
              <span>Sovereign Mode — Running with zero external providers</span>
            </div>
          )}
          <Button type="submit" disabled={saving} className="min-h-[40px] rounded-none cursor-pointer">
            {saving ? <RefreshCw className="size-4 animate-spin" /> : null}
            <span>Save Changes</span>
          </Button>
        </form>

        <form
          onSubmit={handleChangePassword}
          className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
              <Lock className="size-4 text-brand-accent" />
              <span>Change Password</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowPasswords((p) => !p)}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {showPasswords ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              <span>{showPasswords ? 'Hide' : 'Show'}</span>
            </button>
          </div>
          <div>
            <label
              htmlFor="set-cur-pwd"
              className="mb-1.5 block text-xs font-medium text-foreground"
            >
              Current Password
            </label>
            <input
              id="set-cur-pwd"
              type={showPasswords ? 'text' : 'password'}
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="set-new-pwd"
                className="mb-1.5 block text-xs font-medium text-foreground"
              >
                New Password (min 8 chars)
              </label>
              <input
                id="set-new-pwd"
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label
                htmlFor="set-conf-pwd"
                className="mb-1.5 block text-xs font-medium text-foreground"
              >
                Confirm New Password
              </label>
              <input
                id="set-conf-pwd"
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>
          </div>
          <Button type="submit" disabled={changingPwd} className="min-h-[40px] rounded-none cursor-pointer">
            {changingPwd ? <RefreshCw className="size-4 animate-spin" /> : null}
            <span>Update Password</span>
          </Button>
        </form>
      </div>

      {/* Email Verification & API Security Posture */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card">
          <h3 className="font-display text-sm font-semibold text-foreground">
            Email Verification &amp; Session Controls
          </h3>
          <div className="rounded-none bg-secondary/65 p-4 font-mono text-xs">
            <div className="text-muted-foreground">Primary Email</div>
            <div className="mt-1 font-medium text-foreground">{data?.user?.email || '—'}</div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className={data?.user?.emailVerified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                Status: {data?.user?.emailVerified ? 'Verified' : 'Pending verification'}
              </span>
              {data?.user && !data.user.emailVerified && (
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  className="inline-flex items-center gap-1 font-medium text-brand-accent hover:underline cursor-pointer"
                >
                  <Mail className="size-3.5" />
                  <span>Resend Link</span>
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-none bg-secondary/45 p-4">
            <div className="flex items-center gap-2.5 text-xs">
              <Shield className="size-4 text-brand-accent" />
              <span className="text-muted-foreground">Revoke all other active browser sessions</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleRevokeOthers()}
              className="min-h-[36px] rounded-none cursor-pointer"
            >
              <LogOut className="size-3.5" />
              <span>Revoke Others</span>
            </Button>
          </div>
        </div>

        <div className="rounded-none border border-border bg-card p-6 space-y-3 shadow-card">
          <h3 className="font-display text-sm font-semibold text-foreground">
            Workspace Security Posture
          </h3>
          <div className="grid grid-cols-1 gap-3 font-mono text-xs sm:grid-cols-2">
            <div className="rounded-none bg-secondary/65 p-3.5">
              <div className="text-muted-foreground">Password Hashing</div>
              <div className="mt-0.5 font-semibold text-foreground">
                {data?.securitySummary?.passwordHashing || 'scrypt (salt + timingSafeEqual)'}
              </div>
            </div>
            <div className="rounded-none bg-secondary/65 p-3.5">
              <div className="text-muted-foreground">Session Transport</div>
              <div className="mt-0.5 font-semibold text-foreground">
                {data?.securitySummary?.sessionCookieHttpOnly ? 'HttpOnly Cookie + CSRF' : 'Cookie'}
              </div>
            </div>
            <div className="rounded-none bg-secondary/65 p-3.5">
              <div className="text-muted-foreground">API Key Storage</div>
              <div className="mt-0.5 font-semibold text-foreground">
                {data?.securitySummary?.apiKeyHashing || 'HMAC-SHA256'}
              </div>
            </div>
            <div className="rounded-none bg-secondary/65 p-3.5">
              <div className="text-muted-foreground">Email Enforcement</div>
              <div
                className={
                  data?.securitySummary?.emailVerified
                    ? 'mt-0.5 font-semibold text-emerald-700'
                    : 'mt-0.5 font-semibold text-amber-700'
                }
              >
                {data?.securitySummary?.emailVerified ? 'Verified Owner' : 'Verification Required'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sanitized Sessions Table */}
      <div className="rounded-none border border-border bg-card p-6 shadow-card">
        <h3 className="font-display text-sm font-semibold text-foreground">
          Active &amp; Recent Sessions
        </h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Session ID</th>
                <th className="pb-2.5 pr-4 font-medium">Device / Client</th>
                <th className="pb-2.5 pr-4 font-medium">Status</th>
                <th className="pb-2.5 pr-4 font-medium">Created</th>
                <th className="pb-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {(data?.sessions || []).map((s) => {
                const isCurrent = data?.currentSessionId === s.sessionId;
                return (
                  <tr key={s.sessionId}>
                    <td className="py-2.5 pr-4">
                      {s.sessionId}{' '}
                      {isCurrent && (
                        <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-accent">
                          (current)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-muted-foreground max-w-[220px] truncate">
                      {s.deviceLabel || 'Browser session'}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className={s.revokedAt ? 'text-muted-foreground' : 'text-emerald-700 font-medium'}>
                        {s.revokedAt ? 'revoked' : 'active'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums text-muted-foreground">
                      {new Date(s.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 text-right">
                      {!s.revokedAt && !isCurrent ? (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.sessionId)}
                          className="inline-flex items-center gap-1 text-red-600 hover:underline cursor-pointer"
                        >
                          <Trash2 className="size-3" />
                          <span>Revoke</span>
                        </button>
                      ) : (
                        <span className="text-muted-foreground">{isCurrent ? 'Active' : '—'}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Security Audit Log */}
      <div className="rounded-none border border-border bg-card p-6 shadow-card">
        <h3 className="font-display text-sm font-semibold text-foreground">Workspace Audit Log</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Action</th>
                <th className="pb-2.5 pr-4 font-medium">Resource</th>
                <th className="pb-2.5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {(data?.auditLogs || []).slice(0, 15).map((log) => (
                <tr key={log.auditId}>
                  <td className="py-2.5 pr-4 font-medium">{log.action}</td>
                  <td className="py-2.5 pr-4 text-muted-foreground">
                    {log.resourceType} {log.resourceId ? `(${log.resourceId})` : ''}
                  </td>
                  <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Beta Feedback Card */}
      <div className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card">
        <div>
          <h3 className="font-display text-sm font-semibold text-foreground">
            Beta Developer Feedback &amp; Issue Report
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Report extraction challenges, missing features, bugs, or integration difficulties directly to the OriginZero engineering team.
          </p>
        </div>

        {fbSuccess && (
          <div className="flex items-center gap-2 rounded-none border border-emerald-200 bg-emerald-50/80 p-4 text-xs text-emerald-950">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            <span>{fbSuccess}</span>
          </div>
        )}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSubmittingFb(true);
            setFbSuccess(null);
            setError(null);
            try {
              await apiRequest('/api/feedback', {
                method: 'POST',
                body: { category: fbCategory, message: fbMessage, url: fbUrl || undefined },
              });
              setFbMessage('');
              setFbUrl('');
              setFbSuccess('Beta feedback submitted successfully. Thank you for helping us improve OriginZero.');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Failed to submit beta feedback.');
            } finally {
              setSubmittingFb(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fb-cat" className="mb-1.5 block text-xs font-medium text-foreground">
                Feedback Category
              </label>
              <select
                id="fb-cat"
                value={fbCategory}
                onChange={(e) => setFbCategory(e.target.value as any)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3 text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              >
                <option value="extraction">Extraction Quality / Readability Issue</option>
                <option value="bug">Dashboard / Platform Bug</option>
                <option value="feature">Feature Request</option>
                <option value="integration">API / SDK Integration Difficulty</option>
              </select>
            </div>
            <div>
              <label htmlFor="fb-url" className="mb-1.5 block text-xs font-medium text-foreground">
                Target URL (Optional)
              </label>
              <input
                id="fb-url"
                type="url"
                placeholder="https://example.com/article"
                value={fbUrl}
                onChange={(e) => setFbUrl(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>
          </div>
          <div>
            <label htmlFor="fb-msg" className="mb-1.5 block text-xs font-medium text-foreground">
              Details / Description
            </label>
            <textarea
              id="fb-msg"
              required
              rows={3}
              minLength={5}
              placeholder="Describe what happened or what you expected..."
              value={fbMessage}
              onChange={(e) => setFbMessage(e.target.value)}
              className="w-full rounded-none border border-border bg-card p-3 text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
            />
          </div>
          <Button type="submit" disabled={submittingFb} className="min-h-[40px] rounded-none cursor-pointer">
            {submittingFb ? <RefreshCw className="size-4 animate-spin" /> : null}
            <span>Submit Feedback</span>
          </Button>
        </form>
      </div>
    </div>
  );
}
