import {useCallback, useEffect, useState} from 'react';
import {
  Check,
  Copy,
  Edit3,
  Key,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {Button} from '@/src/components/ui/button';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {ApiKeySummary, ProjectSummary} from '@/src/components/dashboard/types';

interface ApiKeysSectionProps {
  projects: ProjectSummary[];
  selectedProjectId: string;
}

export function ApiKeysSection({projects, selectedProjectId}: ApiKeysSectionProps) {
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [projectId, setProjectId] = useState<string>(selectedProjectId || projects[0]?.projectId || '');
  const [environment, setEnvironment] = useState<'development' | 'production'>('development');
  const [creating, setCreating] = useState(false);

  const [revealedSecret, setRevealedSecret] = useState<{label: string; apiKey: string; action: string} | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [renamingKeyId, setRenamingKeyId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => {
    if (selectedProjectId) {
      setProjectId(selectedProjectId);
    } else if (!projectId && projects[0]) {
      setProjectId(projects[0].projectId);
    }
  }, [selectedProjectId, projects, projectId]);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (selectedProjectId) qs.set('projectId', selectedProjectId);
      const res = await apiRequest<{keys: ApiKeySummary[]}>(`/api/keys?${qs.toString()}`);
      setKeys(res.keys || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API keys.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await apiRequest<any>('/api/keys', {
        method: 'POST',
        body: {
          label: label.trim(),
          ...(projectId ? {projectId} : {}),
          environment,
        },
      });
      setRevealedSecret({label: res.label, apiKey: res.apiKey, action: 'created'});
      setLabel('');
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async (keyId: string) => {
    setError(null);
    try {
      const res = await apiRequest<any>(`/api/keys/${encodeURIComponent(keyId)}/rotate`, {
        method: 'POST',
        body: {revokePrevious: true},
      });
      setRevealedSecret({label: res.label, apiKey: res.apiKey, action: 'rotated'});
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate API key.');
    }
  };

  const handleRevoke = async (keyId: string) => {
    setError(null);
    try {
      await apiRequest('/api/keys/revoke', {
        method: 'POST',
        body: {keyId},
      });
      setConfirmRevokeId(null);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke API key.');
    }
  };

  const handleRename = async (keyId: string) => {
    if (!renameValue.trim()) return;
    setError(null);
    try {
      await apiRequest(`/api/keys/${encodeURIComponent(keyId)}`, {
        method: 'PATCH',
        body: {label: renameValue.trim()},
      });
      setRenamingKeyId(null);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename API key.');
    }
  };

  const handleCopy = async () => {
    if (!revealedSecret?.apiKey) return;
    try {
      await navigator.clipboard.writeText(revealedSecret.apiKey);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {}
  };

  const projectMap = new Map(projects.map((p) => [p.projectId, p.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            API Keys
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Keys are hashed with HMAC-SHA256 at rest and only displayed once on creation or rotation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadKeys()}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          {error}
        </div>
      )}

      {revealedSecret && (
        <div className="rounded-xl border border-[#111111] bg-[#F7F7F7] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#111111]">
                API Key {revealedSecret.action === 'rotated' ? 'Rotated' : 'Issued'}: {revealedSecret.label}
              </div>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Copy this secret immediately. For security, OriginZero never stores or reveals raw keys again.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#111111] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] cursor-pointer"
              >
                {copiedSecret ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copiedSecret ? 'Copied' : 'Copy Secret'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="text-xs text-[#6B7280] hover:text-[#111111] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
          <div className="mt-3 select-all break-all rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3 font-mono text-xs text-[#111111]">
            {revealedSecret.apiKey}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Generate New API Key</h3>
        <form onSubmit={handleCreateKey} className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <input
            type="text"
            required
            minLength={2}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key label (e.g. Crawler Worker Prod)"
            className="lg:col-span-5 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
          />
          <select
            aria-label="Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="lg:col-span-3 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="">Workspace-wide (no project)</option>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.name} ({p.environment})
              </option>
            ))}
          </select>
          <select
            aria-label="Key environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as any)}
            className="lg:col-span-2 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="development">development</option>
            <option value="production">production</option>
          </select>
          <Button type="submit" disabled={creating} className="lg:col-span-2 cursor-pointer">
            {creating ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>Create Key</span>
          </Button>
        </form>
      </div>

      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
              <tr>
                <th className="pb-3 pr-4 font-medium">Name</th>
                <th className="pb-3 pr-4 font-medium">Prefix</th>
                <th className="pb-3 pr-4 font-medium">Environment</th>
                <th className="pb-3 pr-4 font-medium">Project</th>
                <th className="pb-3 pr-4 font-medium">Last Used</th>
                <th className="pb-3 pr-4 font-medium">Status</th>
                <th className="pb-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {keys.map((k) => (
                <tr key={k.keyId}>
                  <td className="py-3.5 pr-4">
                    {renamingKeyId === k.keyId ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="rounded-lg border border-[#111111] px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRename(k.keyId)}
                          className="font-semibold hover:underline cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <Key className="size-3.5 text-[#6B7280]" />
                        <span className="font-medium">{k.label}</span>
                        {!k.isRevoked && !k.isAdmin && (
                          <button
                            type="button"
                            aria-label={`Rename ${k.label}`}
                            onClick={() => {
                              setRenamingKeyId(k.keyId);
                              setRenameValue(k.label);
                            }}
                            className="text-[#6B7280] hover:text-[#111111] cursor-pointer"
                          >
                            <Edit3 className="size-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 pr-4 text-[#6B7280]">{k.keyPrefix || 'oz_***'}</td>
                  <td className="py-3.5 pr-4">{k.environment}</td>
                  <td className="py-3.5 pr-4 text-[#6B7280]">
                    {k.projectId ? projectMap.get(k.projectId) || k.projectId : 'Workspace'}
                  </td>
                  <td className="py-3.5 pr-4 text-[#6B7280]">
                    {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="py-3.5 pr-4">
                    <span className={k.isRevoked ? 'text-[#6B7280] line-through' : 'font-semibold text-[#111111]'}>
                      {k.isRevoked ? 'revoked' : 'active'}
                    </span>
                  </td>
                  <td className="py-3.5 text-right">
                    {!k.isRevoked && !k.isAdmin ? (
                      confirmRevokeId === k.keyId ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRevoke(k.keyId)}
                            className="font-semibold text-[#111111] hover:underline cursor-pointer"
                          >
                            Confirm Revoke
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            className="text-[#6B7280] hover:text-[#111111] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleRotate(k.keyId)}
                            className="inline-flex items-center gap-1 text-[#111111] hover:underline cursor-pointer"
                          >
                            <RotateCw className="size-3" />
                            <span>Rotate</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(k.keyId)}
                            className="inline-flex items-center gap-1 text-[#6B7280] hover:text-[#111111] cursor-pointer"
                          >
                            <Trash2 className="size-3" />
                            <span>Revoke</span>
                          </button>
                        </div>
                      )
                    ) : (
                      <span className="text-[#6B7280]">{k.isAdmin ? 'Admin' : 'Revoked'}</span>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && keys.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6B7280]">
                    No API keys found. Create your first key above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
