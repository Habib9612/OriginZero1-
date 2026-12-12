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
import { Button } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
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
      await apiRequest('/api/projects', {
        method: 'POST',
        body: { name, environment },
      });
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
      await apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        body: { name: editName.trim() },
      });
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
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Projects
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Organize API keys, retrieval logs, and analytics by deployment environment or agent application.
          </p>
        </div>
        <span className="rounded-md border border-[#EAEAEA] bg-[#F7F7F7] px-2.5 py-1 font-mono text-[11px] uppercase text-[#6B7280]">
          Role: {orgRole}
        </span>
      </div>

      {!canManageProjects && (
        <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 text-xs text-[#6B7280]">
          Your workspace role (<span className="font-mono text-[#111111]">{orgRole}</span>) has read-only access to project configuration. Contact an owner or admin to create or rename projects.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]"
        >
          {error}
        </div>
      )}

      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Create Project</h3>
        <form onSubmit={handleCreate} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            required
            minLength={2}
            disabled={!canManageProjects}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. Support Agent Production)"
            className="min-h-[42px] flex-1 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none disabled:opacity-60"
          />
          <select
            aria-label="Environment"
            disabled={!canManageProjects}
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as any)}
            className="min-h-[42px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none disabled:opacity-60"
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
                'rounded-xl border bg-[#FFFFFF] p-5 flex flex-col justify-between gap-4 transition-colors',
                isInspected ? 'border-[#111111]' : 'border-[#EAEAEA]'
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-[#EAEAEA] bg-[#F7F7F7]">
                      <FolderKanban className="size-4 text-[#111111]" />
                    </div>
                    <div className="min-w-0">
                      {editingId === p.projectId ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="rounded-lg border border-[#111111] px-2.5 py-1 text-xs text-[#111111]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRename(p.projectId)}
                            className="text-xs font-medium text-[#111111] hover:underline cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="text-xs text-[#6B7280] hover:text-[#111111] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <h4 className="truncate font-display text-sm font-semibold text-[#111111]">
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
                              className="text-[#6B7280] hover:text-[#111111] cursor-pointer"
                            >
                              <Edit3 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#6B7280]">
                        <span className="truncate">{p.projectId}</span>
                        <button
                          type="button"
                          aria-label={`Copy ${p.projectId}`}
                          onClick={() => void handleCopy(p.projectId)}
                          className="inline-flex items-center gap-1 hover:text-[#111111] cursor-pointer"
                        >
                          {copiedId === p.projectId ? (
                            <Check className="size-3" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 font-mono text-[11px] uppercase shrink-0',
                      p.environment === 'production'
                        ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
                        : 'border-[#EAEAEA] bg-[#F7F7F7] text-[#111111]'
                    )}
                  >
                    {p.environment}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-xs">
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-2.5">
                    <div className="text-[11px] text-[#6B7280]">Keys</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                      {p.keyCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-2.5">
                    <div className="text-[11px] text-[#6B7280]">Requests</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                      {p.requestCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-2.5">
                    <div className="text-[11px] text-[#6B7280]">Credits</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                      {p.costUnitsSum.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EAEAEA] pt-3 text-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(p.projectId, 'keys')}
                    className="font-medium text-[#111111] hover:underline cursor-pointer py-1"
                  >
                    Manage Keys →
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(p.projectId, 'requests')}
                    className="font-medium text-[#6B7280] hover:text-[#111111] cursor-pointer py-1"
                  >
                    All Requests →
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    isInspected ? setInspectedProject(null) : void loadProjectDetails(p)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] px-2.5 py-1 font-mono text-[11px] font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
                >
                  <span>{isInspected ? 'Close Inspector' : 'Inspect Scope'}</span>
                </button>
              </div>
            </div>
          );
        })}
        {projects.length === 0 && (
          <div className="md:col-span-2 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-8 text-center text-xs text-[#6B7280]">
            No projects created yet. Create your first project above to scope API keys and request telemetry.
          </div>
        )}
      </div>

      {/* Selected Project Detail Inspector */}
      {inspectedProject && (
        <div className="rounded-xl border border-[#111111] bg-[#FFFFFF] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAEA] pb-4">
            <div>
              <p className="font-mono text-[11px] uppercase text-[#6B7280]">Project Scope Inspector</p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-[#111111]">
                {inspectedProject.name} ({inspectedProject.environment})
              </h3>
              <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                {inspectedProject.projectId} · Created{' '}
                {new Date(inspectedProject.createdAt).toLocaleDateString()}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectProjectScope(inspectedProject.projectId, 'playground')}
                className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:opacity-90 cursor-pointer"
              >
                <span>Test in Playground</span>
                <ArrowRight className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label="Close project inspector"
                onClick={() => setInspectedProject(null)}
                className="rounded-lg border border-[#EAEAEA] p-1.5 text-[#6B7280] hover:text-[#111111] cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {inspectorLoading ? (
            <div className="py-6 text-center font-mono text-xs text-[#6B7280]">
              Loading project keys and activity...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase text-[#6B7280]">
                    Scoped API Keys ({projectKeys.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(inspectedProject.projectId, 'keys')}
                    className="font-mono text-[11px] text-[#111111] hover:underline cursor-pointer"
                  >
                    Open Keys Tab →
                  </button>
                </div>
                <div className="space-y-2">
                  {projectKeys.map((k) => (
                    <div
                      key={k.keyId}
                      className="flex items-center justify-between rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] px-3.5 py-2.5 font-mono text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Key className="size-3.5 shrink-0 text-[#6B7280]" />
                        <span className="truncate font-medium text-[#111111]">{k.label}</span>
                      </div>
                      <span className="shrink-0 text-[#6B7280]">
                        {k.keyPrefix} · {k.isRevoked ? 'revoked' : 'active'}
                      </span>
                    </div>
                  ))}
                  {projectKeys.length === 0 && (
                    <p className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-3 font-mono text-xs text-[#6B7280]">
                      No API keys assigned to this project yet.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase text-[#6B7280]">
                    Recent Project Requests ({projectRequests.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectProjectScope(inspectedProject.projectId, 'requests')}
                    className="font-mono text-[11px] text-[#111111] hover:underline cursor-pointer"
                  >
                    Open Explorer →
                  </button>
                </div>
                <div className="space-y-2">
                  {projectRequests.map((r) => (
                    <div
                      key={r.requestId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] px-3.5 py-2.5 font-mono text-xs"
                    >
                      <span className="truncate text-[#111111]">{r.hostname || r.url}</span>
                      <span className="shrink-0 tabular-nums text-[#6B7280]">
                        {r.layer} · {r.latencyMs} ms
                      </span>
                    </div>
                  ))}
                  {projectRequests.length === 0 && (
                    <p className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-3 font-mono text-xs text-[#6B7280]">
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
