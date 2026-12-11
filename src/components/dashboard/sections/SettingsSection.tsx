import {useCallback, useEffect, useState} from 'react';
import {CheckCircle2, LogOut, Mail, RefreshCw, Shield} from 'lucide-react';
import {Button} from '@/src/components/ui/button';
import {useCustomerAuth} from '@/src/contexts/CustomerAuthContext';
import {apiRequest} from '@/src/lib/apiClient';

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
  currentSessionId: string | null;
  sessions: Array<{
    sessionId: string;
    userAgent: string | null;
    ipAddress: string | null;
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
  const {refreshAuth} = useCustomerAuth();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setError(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: {name, organizationName: orgName},
      });
      await refreshAuth();
      await loadSettings();
      setMsg('Workspace settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResendVerification = async () => {
    setMsg(null);
    setError(null);
    try {
      const res = await apiRequest<{sent: boolean; alreadyVerified?: boolean}>(
        '/api/auth/resend-verification',
        {method: 'POST'}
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

  const handleRevokeOthers = async () => {
    setMsg(null);
    try {
      const res = await apiRequest<{revokedCount: number}>('/api/auth/sessions/revoke-all', {
        method: 'POST',
        body: {keepCurrent: true},
      });
      setMsg(`Revoked ${res.revokedCount} other session(s).`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke sessions.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
          Workspace Settings
        </h2>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Manage profile identity, organization workspace details, active browser sessions, and security audit history.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          {error}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {/* Profile & Organization */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={handleSave} className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-4">
          <h3 className="font-display text-sm font-semibold text-[#111111]">Account &amp; Workspace</h3>
          <div>
            <label htmlFor="set-name" className="mb-1.5 block text-xs font-medium text-[#111111]">
              Full Name
            </label>
            <input
              id="set-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="set-org" className="mb-1.5 block text-xs font-medium text-[#111111]">
              Workspace Name
            </label>
            <input
              id="set-org"
              type="text"
              required
              minLength={2}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
            />
          </div>
          {data?.organization && (
            <div className="font-mono text-[11px] text-[#6B7280]">
              Tenant / Org ID: {data.organization.orgId}
            </div>
          )}
          <Button type="submit" disabled={saving} className="cursor-pointer">
            {saving ? <RefreshCw className="size-4 animate-spin" /> : null}
            <span>Save Changes</span>
          </Button>
        </form>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-4">
          <h3 className="font-display text-sm font-semibold text-[#111111]">Email Verification &amp; Security</h3>
          <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs">
            <div className="text-[#6B7280]">Primary Email</div>
            <div className="mt-1 font-medium text-[#111111]">{data?.user?.email || '—'}</div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[#6B7280]">
                Status: {data?.user?.emailVerified ? 'Verified' : 'Pending verification'}
              </span>
              {data?.user && !data.user.emailVerified && (
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  className="inline-flex items-center gap-1 font-medium text-[#111111] hover:underline cursor-pointer"
                >
                  <Mail className="size-3.5" />
                  <span>Resend Link</span>
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[#EAEAEA] p-4">
            <div className="flex items-center gap-2.5 text-xs">
              <Shield className="size-4 text-[#111111]" />
              <span className="text-[#6B7280]">Revoke all other active browser sessions</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleRevokeOthers()} className="cursor-pointer">
              <LogOut className="size-3.5" />
              <span>Revoke Others</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Sessions Table */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Active &amp; Recent Sessions</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Session ID</th>
                <th className="pb-2.5 pr-4 font-medium">IP</th>
                <th className="pb-2.5 pr-4 font-medium">Status</th>
                <th className="pb-2.5 font-medium text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {(data?.sessions || []).map((s) => (
                <tr key={s.sessionId}>
                  <td className="py-2.5 pr-4">
                    {s.sessionId}{' '}
                    {data?.currentSessionId === s.sessionId && (
                      <span className="ml-1 font-semibold">(current)</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 text-[#6B7280]">{s.ipAddress || 'local'}</td>
                  <td className="py-2.5 pr-4 text-[#6B7280]">
                    {s.revokedAt ? 'revoked' : 'active'}
                  </td>
                  <td className="py-2.5 text-right tabular-nums text-[#6B7280]">
                    {new Date(s.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Security Audit Log */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Workspace Audit Log</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Action</th>
                <th className="pb-2.5 pr-4 font-medium">Resource</th>
                <th className="pb-2.5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {(data?.auditLogs || []).slice(0, 15).map((log) => (
                <tr key={log.auditId}>
                  <td className="py-2.5 pr-4 font-medium">{log.action}</td>
                  <td className="py-2.5 pr-4 text-[#6B7280]">
                    {log.resourceType} {log.resourceId ? `(${log.resourceId})` : ''}
                  </td>
                  <td className="py-2.5 text-right tabular-nums text-[#6B7280]">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
