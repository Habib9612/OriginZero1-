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
import {
  DataTable,
  PageHero,
  SettingsRow,
  SettingsSectionGroup,
} from '@/src/components/shared/page';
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
  const { refreshAuth, logout, deleteAccount } = useCustomerAuth();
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

  // Account & Workspace Deletion state
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Referral link & notification preferences
  const [referral, setReferral] = useState<{ code: string; referralUrl: string; referralCount: number } | null>(null);
  const [refCopied, setRefCopied] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<
    Array<{ emailType: string; label: string; description: string; transactional: boolean; enabled: boolean }>
  >([]);
  const [savingPref, setSavingPref] = useState<string | null>(null);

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
    void apiRequest<{ code: string; referralUrl: string; referralCount: number }>('/api/referrals/me')
      .then(setReferral)
      .catch(() => {});
    void apiRequest<{
      preferences: Array<{
        emailType: string;
        label: string;
        description: string;
        transactional: boolean;
        enabled: boolean;
      }>;
    }>('/api/notifications/preferences')
      .then((res) => setNotifPrefs(res.preferences || []))
      .catch(() => {});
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
      <PageHero
        compact
        variant="light"
        eyebrow="Workspace · Security"
        title="Workspace Settings"
        subline="Manage profile identity, organization workspace role, password security, active browser sessions, and audit history."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={() => void logout()}
            className="min-h-[38px] rounded-none border-oz-ink cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign Out</span>
          </Button>
        }
      />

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
      <div className="rounded-none border border-oz-ink bg-oz-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
              <Cloud className="size-4 text-oz-indigo" />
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

      {/* Profile, Organization & Password — Cal.com two-column SettingsRow layout */}
      <form onSubmit={handleSave}>
        <SettingsSectionGroup
          eyebrow="Identity"
          title="Account & Workspace"
          description="Update your display name and workspace organization label."
          actions={
            data?.orgRole ? (
              <span className="rounded-none border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium uppercase text-indigo-700">
                Role: {data.orgRole}
              </span>
            ) : undefined
          }
        >
          <SettingsRow
            label="Full Name"
            htmlFor="set-name"
            description="Shown in workspace activity logs and invitations."
          >
            <input
              id="set-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-[42px] w-full max-w-md rounded-none border border-oz-line bg-oz-white px-3.5 py-2 text-sm text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
            />
          </SettingsRow>
          <SettingsRow
            label="Workspace Name"
            htmlFor="set-org"
            description={data?.organization ? `Tenant / Org ID: ${data.organization.orgId}` : 'Your organization workspace name.'}
          >
            <input
              id="set-org"
              type="text"
              required
              minLength={2}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="min-h-[42px] w-full max-w-md rounded-none border border-oz-line bg-oz-white px-3.5 py-2 text-sm text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
            />
          </SettingsRow>
          <SettingsRow
            label="Save Profile"
            description={capabilities.noProviderMode ? 'Sovereign Mode — Running with zero external providers' : 'Changes apply across Console and Model Studio.'}
          >
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={saving} className="min-h-[40px] rounded-none cursor-pointer">
                {saving ? <RefreshCw className="size-4 animate-spin" /> : null}
                <span>Save Changes</span>
              </Button>
              {capabilities.noProviderMode && (
                <div
                  className="inline-flex items-center gap-1.5 rounded-none border border-oz-ink bg-oz-mist px-2.5 py-1 text-xs font-medium text-oz-ink"
                  title={
                    capabilities.degradedFeatures.length > 0
                      ? `Degraded features: ${capabilities.degradedFeatures.join('; ')}`
                      : 'Running without external frontier providers.'
                  }
                >
                  <Shield className="size-3.5" />
                  <span>Sovereign Mode</span>
                </div>
              )}
            </div>
          </SettingsRow>
        </SettingsSectionGroup>
      </form>

      <form onSubmit={handleChangePassword}>
        <SettingsSectionGroup
          eyebrow="Credentials"
          title="Change Password"
          description="Updating your password revokes all other active browser sessions."
          actions={
            <button
              type="button"
              onClick={() => setShowPasswords((p) => !p)}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {showPasswords ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              <span>{showPasswords ? 'Hide' : 'Show'}</span>
            </button>
          }
        >
          <SettingsRow
            label="Current Password"
            htmlFor="set-cur-pwd"
            description="Required to authorize password rotation."
          >
            <input
              id="set-cur-pwd"
              type={showPasswords ? 'text' : 'password'}
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="min-h-[42px] w-full max-w-md rounded-none border border-oz-line bg-oz-white px-3.5 py-2 text-sm text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
            />
          </SettingsRow>
          <SettingsRow
            label="New Password"
            htmlFor="set-new-pwd"
            description="Minimum 8 characters. Confirm before saving."
          >
            <div className="grid max-w-md grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                id="set-new-pwd"
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                placeholder="New password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2 text-sm text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
              />
              <input
                id="set-conf-pwd"
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                placeholder="Confirm password"
                aria-label="Confirm New Password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2 text-sm text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
              />
            </div>
          </SettingsRow>
          <SettingsRow label="Apply Password" description="Takes effect immediately.">
            <div>
              <Button type="submit" disabled={changingPwd} className="min-h-[40px] rounded-none cursor-pointer">
                {changingPwd ? <RefreshCw className="size-4 animate-spin" /> : <Lock className="size-3.5" />}
                <span>Update Password</span>
              </Button>
            </div>
          </SettingsRow>
        </SettingsSectionGroup>
      </form>

      {/* Email Verification & API Security Posture */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-none border border-border bg-card p-6 space-y-4">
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
                  className="inline-flex items-center gap-1 font-medium text-oz-indigo hover:underline cursor-pointer"
                >
                  <Mail className="size-3.5" />
                  <span>Resend Link</span>
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-oz-ink bg-oz-stone p-4">
            <div className="flex items-center gap-2.5 text-xs">
              <Shield className="size-4 text-oz-ink" />
              <span className="text-foreground">Revoke all other active browser sessions</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleRevokeOthers()}
              className="min-h-[36px] rounded-none border-oz-ink bg-white text-oz-ink hover:bg-oz-ink hover:text-white cursor-pointer"
            >
              <LogOut className="size-3.5" />
              <span>Revoke Others</span>
            </Button>
          </div>
        </div>

        <div className="rounded-none border border-border bg-card p-6 space-y-3">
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

      {/* Sanitized Sessions DataTable */}
      <DataTable
        eyebrow="Security"
        title="Active & Recent Sessions"
        count={data?.sessions.length ?? 0}
      >
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-oz-line bg-oz-mist/40 text-[10px] text-oz-muted uppercase tracking-[0.08em]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Session ID</th>
              <th className="px-3 py-2.5 font-medium">Device / Client</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 font-medium">Created</th>
              <th className="px-4 py-2.5 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-oz-line text-foreground">
            {(data?.sessions || []).map((s) => {
              const isCurrent = data?.currentSessionId === s.sessionId;
              return (
                <tr key={s.sessionId} className="hover:bg-oz-stone/40 transition-colors">
                  <td className="px-4 py-2.5">
                    {s.sessionId}{' '}
                    {isCurrent && (
                      <span className="ml-1 rounded-none border border-oz-ink bg-oz-mist px-1.5 py-0.5 text-[10px] font-semibold text-oz-ink">
                        (current)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground max-w-[220px] truncate">
                    {s.deviceLabel || 'Browser session'}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={s.revokedAt ? 'text-muted-foreground' : 'text-emerald-700 font-medium'}>
                      {s.revokedAt ? 'revoked' : 'active'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
                    {new Date(s.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 text-right">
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
      </DataTable>

      {/* Security Audit Log DataTable */}
      <DataTable
        eyebrow="Compliance"
        title="Workspace Audit Log"
        count={Math.min(15, data?.auditLogs.length ?? 0)}
      >
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-oz-line bg-oz-mist/40 text-[10px] text-oz-muted uppercase tracking-[0.08em]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Action</th>
              <th className="px-3 py-2.5 font-medium">Resource</th>
              <th className="px-4 py-2.5 font-medium text-right">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-oz-line text-foreground">
            {(data?.auditLogs || []).slice(0, 15).map((log) => (
              <tr key={log.auditId} className="hover:bg-oz-stone/40 transition-colors">
                <td className="px-4 py-2.5 font-medium">{log.action}</td>
                <td className="px-3 py-2.5 text-muted-foreground">
                  {log.resourceType} {log.resourceId ? `(${log.resourceId})` : ''}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                  {new Date(log.createdAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTable>

      {/* Beta Feedback Card */}
      <div className="rounded-none border border-border bg-card p-6 space-y-4">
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
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3 text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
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
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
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
              className="w-full rounded-none border border-border bg-card p-3 text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
            />
          </div>
          <Button type="submit" disabled={submittingFb} className="min-h-[40px] rounded-none cursor-pointer">
            {submittingFb ? <RefreshCw className="size-4 animate-spin" /> : null}
            <span>Submit Feedback</span>
          </Button>
        </form>
      </div>

      {/* Referral Link */}
      {referral && (
        <div className="rounded-none border border-border bg-card p-6 space-y-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground">
              Your referral link
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Share this private code to invite teammates and builders. Attributed signups: <span className="font-mono font-semibold text-foreground">{referral.referralCount}</span>.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              readOnly
              aria-label="Your referral link"
              value={referral.referralUrl}
              className="min-h-[40px] flex-1 rounded-none border border-border bg-oz-mist px-3 font-mono text-xs text-foreground"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                  void navigator.clipboard.writeText(referral.referralUrl);
                  setRefCopied(true);
                  window.setTimeout(() => setRefCopied(false), 1800);
                }
              }}
              className="min-h-[40px] rounded-none border-oz-ink cursor-pointer"
            >
              <span>{refCopied ? 'Copied' : 'Copy link'}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Email Notification Preferences */}
      {notifPrefs.length > 0 && (
        <div className="rounded-none border border-border bg-card p-6 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground">
              Email Notifications
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Control lifecycle and usage alerts for your workspace. Welcome and security emails stay enabled for account safety.
            </p>
          </div>
          <div className="divide-y divide-border">
            {notifPrefs.map((pref) => (
              <div key={pref.emailType} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground flex items-center gap-2">
                    <span>{pref.label}</span>
                    {pref.transactional && (
                      <span className="font-mono text-[10px] uppercase tracking-wider text-oz-indigo">Required</span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{pref.description}</p>
                </div>
                <label className="inline-flex shrink-0 items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label={pref.label}
                    checked={pref.enabled}
                    disabled={pref.transactional || savingPref === pref.emailType}
                    onChange={async (e) => {
                      const nextEnabled = e.target.checked;
                      setSavingPref(pref.emailType);
                      setError(null);
                      try {
                        const res = await apiRequest<{
                          preferences: typeof notifPrefs;
                        }>('/api/notifications/preferences', {
                          method: 'PATCH',
                          body: { emailType: pref.emailType, enabled: nextEnabled },
                        });
                        setNotifPrefs(res.preferences || notifPrefs);
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : 'Could not update notification preference.'
                        );
                      } finally {
                        setSavingPref(null);
                      }
                    }}
                    className="size-4 accent-oz-indigo cursor-pointer disabled:cursor-not-allowed"
                  />
                  <span className="font-mono text-[11px] text-muted-foreground w-7">
                    {pref.enabled ? 'On' : 'Off'}
                  </span>
                </label>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Permanent Account & Workspace Deletion */}
      <div className="rounded-none border border-red-300 bg-card p-6 space-y-4">
        <div>
          <h3 className="font-display text-sm font-semibold text-red-700">
            Delete Workspace &amp; Account
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Permanently deletes your workspace, API keys, vault files, Knowledge Spaces, datasets, intelligence graph records, billing ledger, and user account. This cannot be undone.
          </p>
        </div>

        {data?.orgRole && data.orgRole !== 'owner' ? (
          <p className="text-xs text-muted-foreground">
            Only workspace owners can permanently delete the organization account.
          </p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              if (deleteConfirmText.trim() !== 'DELETE') {
                setError('Type DELETE to confirm permanent workspace and account removal.');
                return;
              }
              setDeletingAccount(true);
              try {
                await deleteAccount({ confirmDelete: 'DELETE', password: deletePassword });
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to delete account.');
                setDeletingAccount(false);
              }
            }}
            className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:items-end"
          >
            <div>
              <label htmlFor="delete-confirm-text" className="mb-1.5 block text-xs font-medium text-foreground">
                Type <span className="font-mono font-semibold">DELETE</span> to confirm
              </label>
              <input
                id="delete-confirm-text"
                type="text"
                required
                placeholder="DELETE"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 font-mono text-xs text-foreground focus:border-red-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="delete-confirm-pwd" className="mb-1.5 block text-xs font-medium text-foreground">
                Current Password
              </label>
              <input
                id="delete-confirm-pwd"
                type="password"
                required
                placeholder="Enter password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2 text-xs text-foreground focus:border-red-600 focus:outline-none"
              />
            </div>
            <Button
              type="submit"
              disabled={deletingAccount || deleteConfirmText.trim() !== 'DELETE' || !deletePassword}
              className="min-h-[42px] rounded-none bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {deletingAccount ? (
                <RefreshCw className="size-4 animate-spin" />
              ) : (
                <Trash2 className="size-4" />
              )}
              <span>Permanently Delete Account</span>
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
