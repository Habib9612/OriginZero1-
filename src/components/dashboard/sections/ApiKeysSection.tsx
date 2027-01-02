import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Copy,
  Edit3,
  Key,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {
  createColumnHelper,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  type SortingState,
  useTable,
} from '@tanstack/react-table';
import { Button } from '@/src/components/ui/button';
import {
  DataTable,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
} from '@/src/components/shared/page';
import { useFirebase } from '@/src/components/FirebaseProvider';
import { apiRequest } from '@/src/lib/apiClient';
import { syncApiKeysToFirestore } from '@/src/lib/firestoreSync';
import { cn } from '@/src/lib/utils';
import type { ApiKeySummary, ProjectSummary } from '@/src/components/dashboard/types';

interface ApiKeysSectionProps {
  projects: ProjectSummary[];
  selectedProjectId: string;
}

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});

const columnHelper = createColumnHelper<typeof features, ApiKeySummary>();

export function ApiKeysSection({ projects, selectedProjectId }: ApiKeysSectionProps) {
  const { user: firebaseUser } = useFirebase();
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);

  const [label, setLabel] = useState('');
  const [projectId, setProjectId] = useState<string>(
    selectedProjectId || projects[0]?.projectId || ''
  );
  const [environment, setEnvironment] = useState<'development' | 'production'>('development');
  const [creating, setCreating] = useState(false);

  const [revealedSecret, setRevealedSecret] = useState<{
    label: string;
    apiKey: string;
    action: string;
    environment: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [renamingKeyId, setRenamingKeyId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => {
    if (selectedProjectId) {
      setProjectId(selectedProjectId);
      const found = projects.find((p) => p.projectId === selectedProjectId);
      if (found) setEnvironment(found.environment);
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
      const res = await apiRequest<{ keys: ApiKeySummary[] }>(`/api/keys?${qs.toString()}`);
      const nextKeys = res.keys || [];
      setKeys(nextKeys);
      if (firebaseUser?.emailVerified && nextKeys.length > 0) {
        void syncApiKeysToFirestore(firebaseUser, nextKeys).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API keys.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, firebaseUser]);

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
          ...(projectId ? { projectId } : {}),
          environment,
        },
      });
      setRevealedSecret({
        label: res.label,
        apiKey: res.apiKey,
        action: 'created',
        environment: res.environment || environment,
      });
      setLabel('');
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = useCallback(
    async (keyId: string) => {
      setError(null);
      try {
        const res = await apiRequest<any>(`/api/keys/${encodeURIComponent(keyId)}/rotate`, {
          method: 'POST',
          body: { revokePrevious: true },
        });
        setRevealedSecret({
          label: res.label,
          apiKey: res.apiKey,
          action: 'rotated',
          environment: res.environment || 'production',
        });
        await loadKeys();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to rotate API key.');
      }
    },
    [loadKeys]
  );

  const handleRevoke = useCallback(
    async (keyId: string) => {
      setError(null);
      try {
        await apiRequest('/api/keys/revoke', {
          method: 'POST',
          body: { keyId },
        });
        setConfirmRevokeId(null);
        await loadKeys();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to revoke API key.');
      }
    },
    [loadKeys]
  );

  const handleRename = useCallback(
    async (keyId: string) => {
      if (!renameValue.trim()) return;
      setError(null);
      try {
        await apiRequest(`/api/keys/${encodeURIComponent(keyId)}`, {
          method: 'PATCH',
          body: { label: renameValue.trim() },
        });
        setRenamingKeyId(null);
        await loadKeys();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to rename API key.');
      }
    },
    [renameValue, loadKeys]
  );

  const handleCopy = async () => {
    if (!revealedSecret?.apiKey) return;
    try {
      await navigator.clipboard.writeText(revealedSecret.apiKey);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {}
  };

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p.name])),
    [projects]
  );

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('label', {
        header: 'Name',
        cell: (info) => {
          const k = info.row.original;
          if (renamingKeyId === k.keyId) {
            return (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="rounded-none border border-oz-indigo px-2 py-1 text-xs text-foreground focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleRename(k.keyId)}
                  className="font-semibold text-oz-indigo hover:underline cursor-pointer"
                >
                  Save
                </button>
              </div>
            );
          }
          return (
            <div className="flex items-center gap-1.5">
              <Key className="size-3.5 text-muted-foreground" />
              <span className="font-medium text-foreground">{k.label}</span>
              {!k.isRevoked && !k.isAdmin && (
                <button
                  type="button"
                  aria-label={`Rename ${k.label}`}
                  onClick={() => {
                    setRenamingKeyId(k.keyId);
                    setRenameValue(k.label);
                  }}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <Edit3 className="size-3" />
                </button>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('keyPrefix', {
        header: 'Prefix',
        cell: (info) => <span className="text-muted-foreground">{info.getValue() || 'oz_***'}</span>,
      }),
      columnHelper.accessor('environment', {
        header: 'Environment',
        cell: (info) => {
          const env = info.getValue();
          return (
            <span
              className={cn(
                'rounded-none border px-2 py-0.5 text-[11px] font-medium uppercase',
                env === 'production'
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-border bg-secondary text-muted-foreground'
              )}
            >
              {env === 'production' ? 'Live' : 'Test'}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => (row.projectId ? projectMap.get(row.projectId) || row.projectId : 'Workspace'), {
        id: 'project',
        header: 'Project',
        cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
      }),
      columnHelper.accessor('createdAt', {
        header: 'Created',
        cell: (info) => (
          <span className="tabular-nums text-muted-foreground">
            {info.getValue() ? new Date(info.getValue()).toLocaleDateString() : '—'}
          </span>
        ),
      }),
      columnHelper.accessor('lastUsedAt', {
        header: 'Last Used',
        cell: (info) => (
          <span className="tabular-nums text-muted-foreground">
            {info.getValue() ? new Date(info.getValue()!).toLocaleString() : 'Never'}
          </span>
        ),
      }),
      columnHelper.accessor('isRevoked', {
        header: 'Status',
        cell: (info) => {
          const revoked = info.getValue();
          return (
            <span className={revoked ? 'text-muted-foreground line-through' : 'font-semibold text-emerald-700'}>
              {revoked ? 'revoked' : 'active'}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: (info) => {
          const k = info.row.original;
          if (k.isRevoked || k.isAdmin) {
            return (
              <div className="text-right text-muted-foreground">{k.isAdmin ? 'Admin' : 'Revoked'}</div>
            );
          }
          if (confirmRevokeId === k.keyId) {
            return (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleRevoke(k.keyId)}
                  className="font-semibold text-red-600 hover:underline cursor-pointer"
                >
                  Confirm Revoke
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRevokeId(null)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            );
          }
          return (
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => void handleRotate(k.keyId)}
                className="inline-flex items-center gap-1 text-oz-indigo hover:underline cursor-pointer"
              >
                <RotateCw className="size-3" />
                <span>Rotate</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmRevokeId(k.keyId)}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="size-3" />
                <span>Revoke</span>
              </button>
            </div>
          );
        },
      }),
    ]),
    [
      renamingKeyId,
      renameValue,
      confirmRevokeId,
      projectMap,
      handleRename,
      handleRotate,
      handleRevoke,
    ]
  );

  const table = useTable({
    features,
    data: keys,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
  });

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Access Control"
        title="API Keys"
        subline="Keys are hashed with HMAC-SHA256 at rest and revealed only once on creation or rotation."
        actions={
          <button
            type="button"
            onClick={() => void loadKeys()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Active Keys"
          value={String(keys.filter((k) => !k.isRevoked).length)}
          tickerValue={keys.filter((k) => !k.isRevoked).length}
          detail="Ready for Bearer authentication"
          icon={Key}
        />
        <StatCard
          label="Live Environment"
          value={String(keys.filter((k) => !k.isRevoked && k.environment === 'production').length)}
          tickerValue={keys.filter((k) => !k.isRevoked && k.environment === 'production').length}
          detail="oz_live_ production keys"
        />
        <StatCard
          label="Test Environment"
          value={String(keys.filter((k) => !k.isRevoked && k.environment !== 'production').length)}
          tickerValue={keys.filter((k) => !k.isRevoked && k.environment !== 'production').length}
          detail="oz_test_ sandbox keys"
        />
        <StatCard
          label="Revoked"
          value={String(keys.filter((k) => k.isRevoked).length)}
          tickerValue={keys.filter((k) => k.isRevoked).length}
          detail="Permanently disabled"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900"
        >
          {error}
        </div>
      )}

      {revealedSecret && (
        <div className="rounded-none border border-emerald-200 bg-emerald-50/75 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-emerald-950">
                API Key {revealedSecret.action === 'rotated' ? 'Rotated' : 'Issued'}:{' '}
                {revealedSecret.label} ({revealedSecret.environment})
              </div>
              <p className="mt-0.5 text-xs text-emerald-900/80">
                Copy this secret immediately. For security, OriginZero never stores or reveals raw keys again.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-none border border-emerald-300 bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-emerald-500 cursor-pointer whitespace-nowrap"
              >
                {copiedSecret ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                <span>{copiedSecret ? 'Copied' : 'Copy Secret'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="text-xs text-emerald-900/70 hover:text-emerald-950 cursor-pointer px-2"
              >
                Dismiss
              </button>
            </div>
          </div>
          <div className="mt-3 select-all break-all rounded-none border border-oz-white/15 bg-oz-ink p-3 font-mono text-xs text-emerald-300">
            {revealedSecret.apiKey}
          </div>
        </div>
      )}

      <SectionBand compact surface="stone" eyebrow="Key Provisioning" title="Generate New API Key">
        <form onSubmit={handleCreateKey} className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <input
            type="text"
            required
            minLength={2}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key label (e.g. Crawler Worker Prod)"
            className="min-h-[42px] lg:col-span-5 rounded-none border border-oz-ink bg-oz-white px-3.5 py-2 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
          />
          <select
            aria-label="Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="min-h-[42px] lg:col-span-3 rounded-none border border-oz-ink bg-oz-white px-3 py-2 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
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
            className="min-h-[42px] lg:col-span-2 rounded-none border border-oz-ink bg-oz-white px-3 py-2 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
          >
            <option value="development">Test (oz_test_)</option>
            <option value="production">Live (oz_live_)</option>
          </select>
          <Button type="submit" disabled={creating} className="min-h-[42px] lg:col-span-2 cursor-pointer">
            {creating ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>Create Key</span>
          </Button>
        </form>
      </SectionBand>

      <DataTable
        eyebrow="Credential Inventory"
        title="API Keys"
        count={keys.length}
      >
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-oz-line bg-oz-mist/40 text-[10px] text-oz-muted uppercase tracking-[0.08em]">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sortable = header.column.getCanSort();
                  return (
                    <th key={header.id} className="px-4 py-2.5 font-medium">
                      {header.isPlaceholder ? null : sortable ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <ArrowUpDown className="size-3 opacity-60" />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-oz-line text-foreground">
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="hover:bg-oz-stone/40 transition-colors">
                {row.getAllCells().map((cell) => (
                  <td key={cell.id} className="px-4 py-3">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
            {!loading && keys.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="p-6">
                  <EmptyState
                    icon={Key}
                    title="No API keys yet"
                    description="Create a key above to authenticate API and MCP requests."
                    docsHref="/docs#auth"
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DataTable>
    </div>
  );
}
