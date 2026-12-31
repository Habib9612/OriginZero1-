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
import {
  BentoGrid,
  BentoTile,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
} from '@/src/components/shared/page';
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
      <PageHero
        compact
        variant="violet"
        eyebrow="Workspace Isolation"
        title="Projects"
        subline="Organize API keys, retrieval logs, and analytics by deployment environment or agent application."
        actions={
          <span className="rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 font-mono text-[11px] font-semibold uppercase text-oz-ink">
            Role: {orgRole}
          </span>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Total Projects"
          value={String(projects.length)}
          tickerValue={projects.length}
          detail={`${projects.filter((p) => p.environment === 'production').length} production · ${projects.filter((p) => p.environment !== 'production').length} dev`}
          icon={FolderKanban}
        />
        <StatCard
          label="Total Scoped Keys"
          value={String(projects.reduce((sum, p) => sum + p.keyCount, 0))}
          tickerValue={projects.reduce((sum, p) => sum + p.keyCount, 0)}
          detail="Assigned across projects"
          icon={Key}
        />
        <StatCard
          label="Total Requests"
          value={projects.reduce((sum, p) => sum + p.requestCount, 0).toLocaleString()}
          tickerValue={projects.reduce((sum, p) => sum + p.requestCount, 0)}
          detail="Cumulative attributed traffic"
        />
        <StatCard
          label="Credits Used"
          value={projects.reduce((sum, p) => sum + p.costUnitsSum, 0).toFixed(2)}
          tickerValue={projects.reduce((sum, p) => sum + p.costUnitsSum, 0)}
          tickerDecimals={2}
          detail="Across all environments"
        />
      </div>

      {!canManageProjects && (
        <div className="rounded-none border border-oz-line bg-oz-stone/60 p-4 text-xs text-oz-muted">
          Your workspace role (<span className="font-mono font-semibold text-oz-ink">{orgRole}</span>) has read-only access to project configuration. Contact an owner or admin to create or rename projects.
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

      <SectionBand compact surface="stone" eyebrow="Provisioning" title="Create Project">
        <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            required
            minLength={2}
            disabled={!canManageProjects}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. Support Agent Production)"
            className="min-h-[42px] flex-1 rounded-none border border-oz-ink bg-oz-white px-3.5 py-2 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none disabled:opacity-60 transition-all"
          />
          <select
            aria-label="Environment"
            disabled={!canManageProjects}
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as any)}
            className="min-h-[42px] rounded-none border border-oz-ink bg-oz-white px-3.5 py-2 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none disabled:opacity-60 transition-all"
          >
            <option value="development">development</option>
            <option value="production">production</option>
          </select>
          <Button type="submit" disabled={creating || !canManageProjects} className="min-h-[42px] cursor-pointer">
            {creating ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>Create Project</span>
          </Button>
        </form>
      </SectionBand>

      <BentoGrid columns={2}>
        {projects.map((p) => {
          const isInspected = inspectedProject?.projectId === p.projectId;
          return (
            <BentoTile
              key={p.projectId}
              interactive
              className={cn(
                'flex flex-col justify-between gap-4',
                isInspected ? 'border-oz-indigo bg-oz-stone/35' : 'border-oz-line'
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-none bg-secondary text-oz-indigo">
                      <FolderKanban className="size-4" />
                    </div>
                    <div className="min-w-0">
                      {editingId === p.projectId ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="rounded-none border border-oz-indigo px-2.5 py-1 text-xs text-foreground focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRename(p.projectId)}
                            className="text-xs font-medium text-oz-indigo hover:underline cursor-pointer"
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
                    className="font-medium text-oz-indigo hover:underline cursor-pointer py-1"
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
                      ? 'border-oz-indigo bg-oz-stone text-oz-indigo'
                      : 'border-border bg-card text-foreground hover:border-foreground/40'
                  )}
                >
                  <span>{isInspected ? 'Close Inspector' : 'Inspect Scope'}</span>
                </button>
              </div>
            </BentoTile>
          );
        })}
        {projects.length === 0 && (
          <div className="md:col-span-2">
            <EmptyState
              icon={FolderKanban}
              title="No projects created yet"
              description="Create your first project above to scope API keys and request telemetry."
            />
          </div>
        )}
      </BentoGrid>

      {/* Selected Project Detail Inspector */}
      {inspectedProject && (
        <div className="rounded-none border border-oz-ink bg-oz-white p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <p className="font-mono text-[11px] uppercase text-oz-indigo">Project Scope Inspector</p>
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
                    className="font-mono text-[11px] text-oz-indigo hover:underline cursor-pointer"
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
                    className="font-mono text-[11px] text-oz-indigo hover:underline cursor-pointer"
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
