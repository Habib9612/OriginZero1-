import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Edit3,
  FolderKanban,
  Key,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { Button } from '@/src/components/ui/button';
import { useFirebase } from '@/src/components/FirebaseProvider';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { syncProjectsToFirestore } from '@/src/lib/firestoreSync';
import { cn } from '@/src/lib/utils';
import type {
  ApiKeySummary,
  ConsoleSectionId,
  ProjectSummary,
  RequestListItem,
} from '@/src/components/dashboard/types';

interface ProjectsSectionProps {
  projects: ProjectSummary[];
  onRefreshProjects: () => Promise<void>;
  onSelectProjectScope: (projectId: string, navigateTo?: ConsoleSectionId) => void;
}

export function ProjectsSection({
  projects,
  onRefreshProjects,
  onSelectProjectScope,
}: ProjectsSectionProps) {
  const { activeOrg } = useCustomerAuth();
  const { user: firebaseUser } = useFirebase();
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'development' | 'production'>('development');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  // Project Detail Inspector state
  const [inspectedProject, setInspectedProject] = useState<ProjectSummary | null>(null);
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [projectKeys, setProjectKeys] = useState<ApiKeySummary[]>([]);
  const [projectRequests, setProjectRequests] = useState<RequestListItem[]>([]);

  const orgRole = activeOrg?.role || 'owner';
  const canManageProjects = orgRole === 'owner' || orgRole === 'admin';

  useEffect(() => {
    if (!inspectedProject) return;
    const latest = projects.find((p) => p.projectId === inspectedProject.projectId);
    if (latest) setInspectedProject(latest);
  }, [projects, inspectedProject]);

  const loadProjectDetails = async (project: ProjectSummary) => {
    setInspectedProject(project);
    setInspectorLoading(true);
    try {
      const [keysRes, reqRes] = await Promise.all([
        apiRequest<{ keys: ApiKeySummary[] }>(
          `/api/keys?projectId=${encodeURIComponent(project.projectId)}`
        ),
        apiRequest<{ items: RequestListItem[] }>(
          `/api/requests?projectId=${encodeURIComponent(project.projectId)}&limit=8`
        ),
      ]);
      setProjectKeys(keysRes.keys || []);
      setProjectRequests(reqRes.items || []);
    } catch {
      setProjectKeys([]);
      setProjectRequests([]);
    } finally {
      setInspectorLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const created = await apiRequest<{ project?: ProjectSummary }>('/api/projects', {
        method: 'POST',
        body: { name, environment },
      });
      if (firebaseUser?.emailVerified && created?.project) {
        await syncProjectsToFirestore(firebaseUser, [created.project]).catch(() => {});
      }
      setName('');
      await onRefreshProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (projectId: string) => {
    if (!editName.trim()) return;
    setError(null);
    try {
      const updated = await apiRequest<{ project?: ProjectSummary }>(
        `/api/projects/${encodeURIComponent(projectId)}`,
        {
          method: 'PATCH',
          body: { name: editName.trim() },
        }
      );
      if (firebaseUser?.emailVerified && updated?.project) {
        await syncProjectsToFirestore(firebaseUser, [updated.project]).catch(() => {});
      }
      setEditingId(null);
      await onRefreshProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename project.');
    }
  };

  const handleCopy = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {}
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Projects
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Organize API keys, retrieval logs, and analytics by deployment environment or agent application.
          </p>
        </div>
        <span className="rounded-none border border-border bg-secondary px-2.5 py-1 font-mono text-[11px] uppercase text-muted-foreground">
          Role: {orgRole}
        </span>
      </div>

      {!canManageProjects && (
        <div className="rounded-none border border-border bg-secondary/70 p-4 text-xs text-muted-foreground">
          Your workspace role (<span className="font-mono font-semibold text-foreground">{orgRole}</span>) has read-only access to project configuration. Contact an owner or admin to create or rename projects.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900"
        >
          {error}
        </div>
      )}

      <div className="rounded-none border border-border bg-card p-6">
        <h3 className="font-display text-sm font-semibold text-foreground">Create Project</h3>
        <form onSubmit={handleCreate} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            required
            minLength={2}
            disabled={!canManageProjects}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. Support Agent Production)"
            className="min-h-[42px] flex-1 rounded-none border border-border bg-card px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none disabled:opacity-60 transition-all"
          />
          <select
            aria-label="Environment"
            disabled={!canManageProjects}
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as any)}
            className="min-h-[42px] rounded-none border border-border bg-card px-3.5 py-2 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none disabled:opacity-60 transition-all"
          >
            <option value="development">development</option>
            <option value="production">production</option>
          </select>
          <Button type="submit" disabled={creating || !canManageProjects} className="min-h-[42px] cursor-pointer">
            {creating ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>Create Project</span>
          </Button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {projects.map((p) => {
          const isInspected = inspectedProject?.projectId === p.projectId;
          return (
            <div
              key={p.projectId}
              className={cn(
                'rounded-none border bg-card p-5 flex flex-col justify-between gap-4 transition-all',
                isInspected ? 'border-brand-accent ring-1 ring-brand-accent/20 shadow-soft' : 'border-border hover:border-slate-300'
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-none bg-secondary text-brand-accent">
                      <FolderKanban className="size-4" />
                    </div>
                    <div className="min-w-0">
                      {editingId === p.projectId ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="rounded-none border border-brand-accent px-2.5 py-1 text-xs text-foreground focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRename(p.projectId)}
                            className="text-xs font-medium text-brand-accent hover:underline cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <h4 className="truncate font-display text-sm font-semibold text-foreground">
                            {p.name}
                          </h4>
                          {canManageProjects && (
                            <button
                              type="button"
                              aria-label={`Rename ${p.name}`}
                              onClick={() => {
                                setEditingId(p.projectId);
                                setEditName(p.name);
                              }}
                              className="text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <Edit3 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                        <span className="truncate">{p.projectId}</span>
                        <button
                          type="button"
                          aria-label={`Copy ${p.projectId}`}
                          onClick={() => void handleCopy(p.projectId)}
                          className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
                        >
                          {copiedId === p.projectId ? (
                            <Check className="size-3 text-emerald-600" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'rounded-none px-2 py-0.5 font-mono text-[11px] font-medium uppercase shrink-0',
                      p.environment === 'production'
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'bg-secondary text-muted-foreground'
                    )}
                  >
                    {p.environment}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 divide-x divide-border rounded-none bg-secondary/70 font-mono text-xs">
                  <div className="p-2.5">
                    <div className="text-[11px] text-muted-foreground">Keys</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                      {p.keyCount}
                    </div>
                  </div>
                  <div className="p-2.5">
                    <div className="text-[11px] text-muted-foreground">Requests</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                      {p.requestCount}
                    </div>
                  </div>
                  <div className="p-2.5">
                    <div className="text-[11px] text-muted-foreground">Credits</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                      {p.costUnitsSum.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(p.projectId, 'keys')}
                    className="font-medium text-brand-accent hover:underline cursor-pointer py-1"
                  >
                    Manage Keys →
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(p.projectId, 'requests')}
                    className="font-medium text-muted-foreground hover:text-foreground cursor-pointer py-1"
                  >
                    All Requests →
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    isInspected ? setInspectedProject(null) : void loadProjectDetails(p)
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-none border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors cursor-pointer',
                    isInspected
                      ? 'border-brand-accent bg-indigo-50/70 text-brand-accent'
                      : 'border-border bg-card text-foreground hover:border-foreground/40'
                  )}
                >
                  <span>{isInspected ? 'Close Inspector' : 'Inspect Scope'}</span>
                </button>
              </div>
            </div>
          );
        })}
        {projects.length === 0 && (
          <div className="md:col-span-2 rounded-none border border-border bg-secondary/60 p-8 text-center text-xs text-muted-foreground">
            No projects created yet. Create your first project above to scope API keys and request telemetry.
          </div>
        )}
      </div>

      {/* Selected Project Detail Inspector */}
      {inspectedProject && (
        <div className="rounded-none border border-brand-accent/40 bg-card p-6 space-y-5 shadow-card">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <p className="font-mono text-[11px] uppercase text-brand-accent">Project Scope Inspector</p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-foreground">
                {inspectedProject.name} ({inspectedProject.environment})
              </h3>
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {inspectedProject.projectId} · Created{' '}
                {new Date(inspectedProject.createdAt).toLocaleDateString()}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectProjectScope(inspectedProject.projectId, 'playground')}
                className="inline-flex items-center gap-1 rounded-none bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer whitespace-nowrap"
              >
                <span>Test in Playground</span>
                <ArrowRight className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label="Close project inspector"
                onClick={() => setInspectedProject(null)}
                className="rounded-none border border-border p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {inspectorLoading ? (
            <div className="py-6 text-center font-mono text-xs text-muted-foreground">
              Loading project keys and activity...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase text-muted-foreground">
                    Scoped API Keys ({projectKeys.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(inspectedProject.projectId, 'keys')}
                    className="font-mono text-[11px] text-brand-accent hover:underline cursor-pointer"
                  >
                    Open Keys Tab →
                  </button>
                </div>
                <div className="divide-y divide-border rounded-none bg-secondary/65">
                  {projectKeys.map((k) => (
                    <div
                      key={k.keyId}
                      className="flex items-center justify-between px-3.5 py-2.5 font-mono text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Key className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium text-foreground">{k.label}</span>
                      </div>
                      <span
                        className={cn(
                          'shrink-0',
                          k.isRevoked ? 'text-muted-foreground line-through' : 'text-emerald-700 font-medium'
                        )}
                      >
                        {k.keyPrefix} · {k.isRevoked ? 'revoked' : 'active'}
                      </span>
                    </div>
                  ))}
                  {projectKeys.length === 0 && (
                    <p className="p-3 font-mono text-xs text-muted-foreground">
                      No API keys assigned to this project yet.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase text-muted-foreground">
                    Recent Project Requests ({projectRequests.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(inspectedProject.projectId, 'requests')}
                    className="font-mono text-[11px] text-brand-accent hover:underline cursor-pointer"
                  >
                    Open Explorer →
                  </button>
                </div>
                <div className="divide-y divide-border rounded-none bg-secondary/65">
                  {projectRequests.map((r) => (
                    <div
                      key={r.requestId}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 font-mono text-xs"
                    >
                      <span className="truncate text-foreground">{r.hostname || r.url}</span>
                      <span className="inline-flex items-center gap-2 shrink-0 tabular-nums text-muted-foreground">
                        <TierBadge label={r.layer} />
                        <span>{r.latencyMs} ms</span>
                      </span>
                    </div>
                  ))}
                  {projectRequests.length === 0 && (
                    <p className="p-3 font-mono text-xs text-muted-foreground">
                      No requests executed under this project yet.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
