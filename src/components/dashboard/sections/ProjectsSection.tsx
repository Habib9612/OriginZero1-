import {useState} from 'react';
import {Check, Copy, Edit3, FolderKanban, Plus, RefreshCw} from 'lucide-react';
import {Button} from '@/src/components/ui/button';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {ConsoleSectionId, ProjectSummary} from '@/src/components/dashboard/types';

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
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'development' | 'production'>('development');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await apiRequest('/api/projects', {
        method: 'POST',
        body: {name, environment},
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
        body: {name: editName.trim()},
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
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
          Projects
        </h2>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Organize API keys, retrieval logs, and analytics by deployment environment or agent application.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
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
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. Support Agent Production)"
            className="flex-1 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
          />
          <select
            aria-label="Environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as any)}
            className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="development">development</option>
            <option value="production">production</option>
          </select>
          <Button type="submit" disabled={creating} className="cursor-pointer">
            {creating ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>Create Project</span>
          </Button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {projects.map((p) => (
          <div key={p.projectId} className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5 flex flex-col justify-between gap-4">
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
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h4 className="truncate font-display text-sm font-semibold text-[#111111]">
                          {p.name}
                        </h4>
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
                      </div>
                    )}
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#6B7280]">
                      <span>{p.projectId}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(p.projectId)}
                        className="inline-flex items-center gap-1 hover:text-[#111111] cursor-pointer"
                      >
                        {copiedId === p.projectId ? <Check className="size-3" /> : <Copy className="size-3" />}
                      </button>
                    </div>
                  </div>
                </div>
                <span
                  className={cn(
                    'rounded-md border px-2 py-0.5 font-mono text-[11px] uppercase',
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
                  <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">{p.keyCount}</div>
                </div>
                <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-2.5">
                  <div className="text-[11px] text-[#6B7280]">Requests</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">{p.requestCount}</div>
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
              <button
                type="button"
                onClick={() => onSelectProjectScope(p.projectId, 'keys')}
                className="font-medium text-[#111111] hover:underline cursor-pointer"
              >
                Manage Keys →
              </button>
              <button
                type="button"
                onClick={() => onSelectProjectScope(p.projectId, 'requests')}
                className="font-medium text-[#6B7280] hover:text-[#111111] cursor-pointer"
              >
                Inspect Requests →
              </button>
            </div>
          </div>
        ))}
        {projects.length === 0 && (
          <div className="md:col-span-2 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-8 text-center text-xs text-[#6B7280]">
            No projects created yet. Create your first project above to scope API keys and request telemetry.
          </div>
        )}
      </div>
    </div>
  );
}
