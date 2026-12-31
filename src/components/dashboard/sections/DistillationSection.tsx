/**
 * OriginZero Model Studio — Phase 10 Distillation Bridge UI Section.
 *
 * Mounted as the "Distillation" tab inside TrainingStudioSection.
 * When ORIGINZERO_DISTILLATION_ENABLED is off, renders a clear locked state
 * without issuing any API calls to the distillation router.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Database,
  GitCompare,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Square,
  TestTube2,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import type { StudioCapabilities } from '@/src/lib/studioCapabilities';
import { cn } from '@/src/lib/utils';
import { AnimatedBeam, SectionBand } from '@/src/components/shared/page';

type DistillationTaskType = 'instruction' | 'chat' | 'qa';
type DistillationStatus =
  | 'queued'
  | 'generating'
  | 'validating'
  | 'dataset_ready'
  | 'training'
  | 'evaluating'
  | 'completed'
  | 'failed'
  | 'cancelled';
type TeacherType = 'open_weight' | 'provider_api' | 'local' | 'custom';

export interface DistillationJobItem {
  jobId: string;
  teacherModelId: string;
  teacherType: TeacherType;
  studentName: string;
  sourceSpaceId: string | null;
  sourceDatasetId: string | null;
  taskType: DistillationTaskType;
  targetRecordCount: number;
  qualityThreshold: number;
  templateVersion: string;
  autoTrain: boolean;
  autoEval: boolean;
  status: DistillationStatus;
  generatedCount: number;
  acceptedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  teacherCostCents: number;
  datasetId: string | null;
  datasetVersionId: string | null;
  finetuneJobId: string | null;
  studentModelId: string | null;
  evalRunId: string | null;
  teacherEvalRunId: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  staleSourceCount?: number;
  staleMessage?: string | null;
}

export interface DistillationComparison {
  available: boolean;
  reason?: string;
  jobId: string;
  studentModelId: string | null;
  teacherModelId: string;
  evalRunId: string | null;
  teacherEvalRunId: string | null;
  overallRetentionPct: number | null;
  summaryLine: string | null;
  metrics: Array<{
    key: string;
    label: string;
    teacherScore: number;
    studentScore: number;
    delta: number;
    retentionPct: number | null;
  }>;
  studentLatencyMs: number | null;
  teacherLatencyMs: number | null;
  studentCostUsd: number | null;
  teacherCostUsd: number | null;
}

export interface DistillationSectionProps {
  capabilities: StudioCapabilities;
  datasets: Array<{
    datasetId: string;
    name: string;
    recordCount?: number;
    approvedCount?: number;
  }>;
  spaces: Array<{
    spaceId: string;
    name: string;
  }>;
  models: Array<{
    modelId: string;
    displayName: string;
    provider: string;
  }>;
  onOpenDataset?: (datasetId: string) => void;
}

const PIPELINE_STAGES: Array<{ id: string; label: string }> = [
  { id: 'generate', label: 'Generate' },
  { id: 'validate', label: 'Validate' },
  { id: 'dataset', label: 'Dataset' },
  { id: 'train', label: 'Train' },
  { id: 'evaluate', label: 'Evaluate' },
];

function getStageState(
  job: DistillationJobItem,
  stageId: string
): 'done' | 'active' | 'pending' | 'skipped' | 'failed' {
  const s = job.status;
  if (stageId === 'generate') {
    if (s === 'generating') return 'active';
    if (s === 'queued') return 'pending';
    if (s === 'failed' && !job.datasetId && job.generatedCount === 0) return 'failed';
    return 'done';
  }
  if (stageId === 'validate') {
    if (s === 'validating') return 'active';
    if (s === 'queued' || s === 'generating') return 'pending';
    if (s === 'failed' && !job.datasetId) return 'failed';
    return 'done';
  }
  if (stageId === 'dataset') {
    if (job.datasetId) return 'done';
    if (s === 'failed' || s === 'cancelled') return 'pending';
    return 'pending';
  }
  if (stageId === 'train') {
    if (!job.autoTrain) return 'skipped';
    if (s === 'training') return 'active';
    if (job.studentModelId || s === 'evaluating' || s === 'completed') return 'done';
    if (s === 'failed' && job.finetuneJobId) return 'failed';
    return 'pending';
  }
  if (stageId === 'evaluate') {
    if (!job.autoEval) return 'skipped';
    if (s === 'evaluating') return 'active';
    if (job.evalRunId && job.teacherEvalRunId) return 'done';
    if (s === 'failed' && job.studentModelId) return 'failed';
    return 'pending';
  }
  return 'pending';
}

function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  if (safe === 0) return '$0.00';
  if (safe < 1) return `${safe.toFixed(3)}¢`;
  return `$${(safe / 100).toFixed(4)}`;
}

function deriveTeacherBadge(provider: string): { label: string; zeroRisk: boolean } {
  if (provider === 'ollama' || provider === 'llamafactory') {
    return { label: 'local', zeroRisk: true };
  }
  if (provider === 'openai_compatible') {
    return { label: 'open_weight', zeroRisk: true };
  }
  if (provider === 'custom_http') {
    return { label: 'custom', zeroRisk: false };
  }
  return { label: 'provider_api', zeroRisk: false };
}

function statusChipClasses(status: DistillationStatus): string {
  switch (status) {
    case 'completed':
    case 'dataset_ready':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'generating':
    case 'validating':
    case 'training':
    case 'evaluating':
      return 'border-indigo-200 bg-indigo-50 text-indigo-700';
    case 'queued':
      return 'border-amber-200 bg-amber-50 text-amber-700';
    case 'failed':
      return 'border-red-200 bg-red-50 text-red-700';
    case 'cancelled':
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600';
  }
}

const LOCAL_TEACHER_PROVIDERS = new Set([
  'ollama',
  'llamafactory',
  'openai_compatible',
  'custom_http',
]);

export function DistillationSection({
  capabilities,
  datasets,
  spaces,
  models,
  onOpenDataset,
}: DistillationSectionProps) {
  const eligibleModels = useMemo(
    () =>
      capabilities.noProviderMode
        ? models.filter((m) => LOCAL_TEACHER_PROVIDERS.has(m.provider))
        : models,
    [models, capabilities.noProviderMode]
  );
  const [jobs, setJobs] = useState<DistillationJobItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [comparison, setComparison] = useState<DistillationComparison | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // 4-step wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [sourceKind, setSourceKind] = useState<'dataset' | 'space'>('dataset');
  const [sourceDatasetId, setSourceDatasetId] = useState('');
  const [sourceSpaceId, setSourceSpaceId] = useState('');
  const [teacherModelId, setTeacherModelId] = useState('');
  const [teacherTestStatus, setTeacherTestStatus] = useState<{
    testing: boolean;
    ok?: boolean;
    message?: string;
  }>({ testing: false });
  const [taskType, setTaskType] = useState<DistillationTaskType>('instruction');
  const [targetRecordCount, setTargetRecordCount] = useState(250);
  const [qualityThreshold, setQualityThreshold] = useState(60);
  const [customTemplate, setCustomTemplate] = useState('');
  const [autoTrain, setAutoTrain] = useState(false);
  const [autoEval, setAutoEval] = useState(false);
  const [studentName, setStudentName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadJobs = useCallback(async () => {
    if (!capabilities.distillation) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ jobs: DistillationJobItem[] }>(
        '/api/model-intelligence/distillation/jobs'
      );
      setJobs(res.jobs ?? []);
      setSelectedJobId((prev) => prev || res.jobs?.[0]?.jobId || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load distillation jobs.');
    } finally {
      setLoading(false);
    }
  }, [capabilities.distillation]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // Seed default selections when data arrives
  useEffect(() => {
    if (!sourceDatasetId && datasets[0]) setSourceDatasetId(datasets[0].datasetId);
    if (!sourceSpaceId && spaces[0]) setSourceSpaceId(spaces[0].spaceId);
    if (eligibleModels.length === 0) {
      if (teacherModelId) setTeacherModelId('');
    } else if (!teacherModelId || !eligibleModels.some((m) => m.modelId === teacherModelId)) {
      setTeacherModelId(eligibleModels[0].modelId);
    }
  }, [datasets, spaces, eligibleModels, sourceDatasetId, sourceSpaceId, teacherModelId]);

  const selectedJob = useMemo(
    () => jobs.find((j) => j.jobId === selectedJobId) ?? null,
    [jobs, selectedJobId]
  );

  // Load comparison report for the selected job
  useEffect(() => {
    if (!capabilities.distillation || !selectedJobId) {
      setComparison(null);
      return;
    }
    let cancelled = false;
    setComparisonLoading(true);
    void apiRequest<{ comparison: DistillationComparison }>(
      `/api/model-intelligence/distillation/jobs/${selectedJobId}/comparison`
    )
      .then((res) => {
        if (!cancelled) setComparison(res.comparison);
      })
      .catch(() => {
        if (!cancelled) setComparison(null);
      })
      .finally(() => {
        if (!cancelled) setComparisonLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [capabilities.distillation, selectedJobId, selectedJob?.evalRunId, selectedJob?.teacherEvalRunId]);

  // Poll active jobs
  useEffect(() => {
    if (!capabilities.distillation) return;
    const active = jobs.filter((j) =>
      ['queued', 'generating', 'validating', 'training', 'evaluating'].includes(j.status)
    );
    if (active.length === 0) return;

    const timer = window.setInterval(() => {
      void loadJobs();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [capabilities.distillation, jobs, loadJobs]);

  const handleTestTeacher = async () => {
    if (!teacherModelId) return;
    setTeacherTestStatus({ testing: true });
    try {
      const res = await apiRequest<{ ok: boolean; latencyMs?: number; error?: string }>(
        `/api/model-intelligence/models/${teacherModelId}/test`,
        { method: 'POST' }
      );
      setTeacherTestStatus({
        testing: false,
        ok: res.ok,
        message: res.ok
          ? `Connected${res.latencyMs !== undefined ? ` (${res.latencyMs} ms)` : ''}`
          : res.error || 'Connection test failed',
      });
    } catch (err) {
      setTeacherTestStatus({
        testing: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    }
  };

  const handleCreateJob = async () => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        teacherModelId,
        sourceDatasetId: sourceKind === 'dataset' ? sourceDatasetId || null : null,
        sourceSpaceId: sourceKind === 'space' ? sourceSpaceId || null : null,
        taskType,
        targetRecordCount,
        qualityThreshold,
        customTemplate: customTemplate.trim() || null,
        autoTrain: capabilities.llamafactory ? autoTrain : false,
        autoEval,
        studentName: studentName.trim() || undefined,
      };
      const res = await apiRequest<{ job: DistillationJobItem }>(
        '/api/model-intelligence/distillation/jobs',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setJobs((prev) => [res.job, ...prev]);
      setSelectedJobId(res.job.jobId);
      setWizardOpen(false);
      setWizardStep(1);
      setNotice('Distillation job queued. Generated records will require human review before training.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create distillation job.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setCancellingId(jobId);
    setError(null);
    try {
      const res = await apiRequest<{ job: DistillationJobItem }>(
        `/api/model-intelligence/distillation/jobs/${jobId}/cancel`,
        { method: 'POST' }
      );
      setJobs((prev) => prev.map((j) => (j.jobId === jobId ? res.job : j)));
      setNotice('Distillation job cancelled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel distillation job.');
    } finally {
      setCancellingId(null);
    }
  };

  // Locked state when feature flag is OFF
  if (!capabilities.distillation) {
    return (
      <div className="rounded-none border border-dashed border-oz-line bg-oz-mist/60 p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-none border border-oz-violet-soft bg-oz-stone text-oz-indigo">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-oz-ink">
          Distillation Bridge is disabled
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-oz-muted">
          Turn verified Knowledge Spaces or governed datasets into a fine-tuned model you own using any connected teacher model. Enable{' '}
          <code className="rounded-none border border-oz-line bg-oz-white px-1.5 py-0.5 font-mono text-[11px] text-oz-ink">
            ORIGINZERO_DISTILLATION_ENABLED=true
          </code>{' '}
          to unlock distillation jobs, task templates, and student-vs-teacher comparisons.
        </p>
      </div>
    );
  }

  const selectedDataset = datasets.find((d) => d.datasetId === sourceDatasetId);

  return (
    <div className="space-y-5">
      <SectionBand
        surface="stone"
        compact
        eyebrow="Phase 10 · Knowledge transfer"
        title="Distillation Bridge"
        description="Generate grounded, governance-pending datasets from any connected teacher model, then fine-tune and compare a local student."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadJobs()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 py-2 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setWizardStep(1);
                setWizardOpen(true);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-3.5 py-2 text-xs font-semibold text-oz-lime transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <Plus className="h-3.5 w-3.5" />
              New Distillation Job
            </button>
          </>
        }
      >
        <AnimatedBeam
          accent="lime"
          dark
          eyebrow="Distillation pipeline"
          activeIndex={
            selectedJob
              ? selectedJob.status === 'completed' ||
                selectedJob.status === 'training' ||
                selectedJob.status === 'evaluating' ||
                selectedJob.studentModelId
                ? 2
                : selectedJob.datasetId || selectedJob.status === 'dataset_ready'
                  ? 1
                  : 0
              : 0
          }
          nodes={[
            {
              id: 'teacher',
              label: 'Teacher Model',
              detail: selectedJob
                ? `${selectedJob.teacherType} · ${selectedJob.generatedCount}/${selectedJob.targetRecordCount} generated`
                : 'Generates grounded Q&A candidates for review',
              metric: selectedJob ? formatCents(selectedJob.teacherCostCents) : undefined,
            },
            {
              id: 'dataset',
              label: 'Governed Dataset',
              detail: selectedJob
                ? `${selectedJob.acceptedCount} accepted · ${selectedJob.rejectedCount} rejected`
                : 'Human review required before training export',
              metric: selectedJob?.datasetId ? 'Linked' : 'Pending',
            },
            {
              id: 'student',
              label: 'Student Model',
              detail: selectedJob
                ? `${selectedJob.studentName} · ${selectedJob.status}`
                : 'Local owned weights trained on approved records',
              metric: selectedJob?.status === 'completed' ? 'Ready' : undefined,
            },
          ]}
        />
      </SectionBand>

      {error && (
        <div className="flex items-start gap-2 rounded-none border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-none border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 4-Step New Distillation Job Wizard */}
      {wizardOpen && (
        <div className="space-y-5 rounded-none border border-oz-ink bg-oz-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-oz-line pb-3">
            <div>
              <h3 className="text-sm font-semibold text-oz-ink">New Distillation Job</h3>
              <p className="text-xs text-oz-muted">Step {wizardStep} of 4</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {[
                { n: 1, label: 'Source' },
                { n: 2, label: 'Teacher' },
                { n: 3, label: 'Task' },
                { n: 4, label: 'Options' },
              ].map((s) => (
                <span
                  key={s.n}
                  className={cn(
                    'rounded-none border px-2 py-0.5 font-mono font-semibold',
                    wizardStep === s.n
                      ? 'border-oz-ink bg-oz-ink text-oz-lime'
                      : wizardStep > s.n
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-oz-line bg-oz-mist text-oz-muted'
                  )}
                >
                  {s.n}. {s.label}
                </span>
              ))}
            </div>
          </div>

          {wizardStep === 1 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSourceKind('dataset')}
                  className={cn(
                    'rounded-none border px-3 py-1.5 text-xs font-medium',
                    sourceKind === 'dataset'
                      ? 'border-foreground bg-foreground text-white'
                      : 'border-border bg-white text-foreground hover:bg-slate-50'
                  )}
                >
                  Governed Dataset
                </button>
                <button
                  type="button"
                  onClick={() => setSourceKind('space')}
                  className={cn(
                    'rounded-none border px-3 py-1.5 text-xs font-medium',
                    sourceKind === 'space'
                      ? 'border-foreground bg-foreground text-white'
                      : 'border-border bg-white text-foreground hover:bg-slate-50'
                  )}
                >
                  Knowledge Space
                </button>
              </div>

              {sourceKind === 'dataset' ? (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-foreground">Select governed dataset</span>
                  <select
                    aria-label="Source dataset"
                    value={sourceDatasetId}
                    onChange={(e) => setSourceDatasetId(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="">Choose a dataset...</option>
                    {datasets.map((d) => (
                      <option key={d.datasetId} value={d.datasetId}>
                        {d.name} ({d.approvedCount ?? d.recordCount ?? 0} approved records)
                      </option>
                    ))}
                  </select>
                  {selectedDataset && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-muted-foreground">
                      <span>{selectedDataset.recordCount ?? 0} total records</span>
                      <span>•</span>
                      <span>{selectedDataset.approvedCount ?? 0} approved</span>
                      {capabilities.datasetLineage && (
                        <span className="rounded-none border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800">
                          Lineage tracked
                        </span>
                      )}
                    </div>
                  )}
                </label>
              ) : (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-foreground">Select Knowledge Space</span>
                  <select
                    aria-label="Source Knowledge Space"
                    value={sourceSpaceId}
                    onChange={(e) => setSourceSpaceId(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="">Choose a Knowledge Space...</option>
                    {spaces.map((s) => (
                      <option key={s.spaceId} value={s.spaceId}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-foreground">Choose a connected teacher model</div>
              {capabilities.noProviderMode && (
                <div className="rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  Sovereign Mode is active — only local and self-hosted teacher providers (Ollama, LLaMA-Factory, OpenAI-compatible, custom HTTP) are available.
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {eligibleModels.map((m) => {
                  const badge = deriveTeacherBadge(m.provider);
                  const active = teacherModelId === m.modelId;
                  return (
                    <button
                      key={m.modelId}
                      type="button"
                      onClick={() => {
                        setTeacherModelId(m.modelId);
                        setTeacherTestStatus({ testing: false });
                      }}
                      className={cn(
                        'flex flex-col items-start rounded-none border p-3 text-left text-xs transition-colors',
                        active
                          ? 'border-foreground bg-slate-50 ring-1 ring-foreground/20'
                          : 'border-border bg-white hover:bg-slate-50'
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{m.displayName}</span>
                        <span className="rounded-none border border-oz-line bg-oz-mist px-1.5 py-0.5 font-mono text-[10px] font-semibold text-oz-ink">
                          {badge.label}
                        </span>
                      </div>
                      <span className="mt-1 text-[11px] text-oz-muted">Provider: {m.provider}</span>
                      {badge.zeroRisk && (
                        <span className="mt-1.5 rounded-none border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Zero licensing risk
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {eligibleModels.length === 0 && (
                <div className="rounded-none border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  {capabilities.noProviderMode
                    ? 'No local or self-hosted teacher models connected. Connect Ollama, LLaMA-Factory, or a self-hosted endpoint in Connected AI Models first.'
                    : 'No connected models available. Connect a teacher model in Connected AI Models first.'}
                </div>
              )}
              {teacherModelId && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleTestTeacher()}
                    disabled={teacherTestStatus.testing}
                    className="inline-flex items-center gap-1.5 rounded-none border border-border bg-white px-3 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50 disabled:opacity-50"
                  >
                    <TestTube2 className="h-3.5 w-3.5" />
                    {teacherTestStatus.testing ? 'Testing...' : 'Test Connection'}
                  </button>
                  {teacherTestStatus.message && (
                    <span
                      className={cn(
                        'text-xs',
                        teacherTestStatus.ok ? 'text-emerald-700' : 'text-red-700'
                      )}
                    >
                      {teacherTestStatus.message}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {wizardStep === 3 && (
            <div className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-3">
                {(['instruction', 'chat', 'qa'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTaskType(t)}
                    className={cn(
                      'rounded-none border p-3 text-left transition-colors',
                      taskType === t
                        ? 'border-foreground bg-slate-50 ring-1 ring-foreground/20'
                        : 'border-border bg-white hover:bg-slate-50'
                    )}
                  >
                    <div className="font-semibold capitalize text-foreground">{t}</div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {t === 'instruction'
                        ? 'Instruction + grounded answer pairs'
                        : t === 'chat'
                          ? 'Multi-turn grounded conversations'
                          : 'Extractive factual Q&A pairs'}
                    </div>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">
                    Target record count: <strong className="font-mono">{targetRecordCount.toLocaleString()}</strong>
                  </span>
                  <input
                    type="range"
                    min={50}
                    max={10000}
                    step={50}
                    value={targetRecordCount}
                    onChange={(e) => setTargetRecordCount(Number(e.target.value))}
                    className="w-full"
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>50</span>
                    <span>10,000</span>
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Quality threshold (0–100)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={qualityThreshold}
                    onChange={(e) => setQualityThreshold(Number(e.target.value))}
                    className="w-full rounded-none border border-border px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="font-medium text-foreground">
                  Optional custom prompt template (must include <code>{'{{context}}'}</code>)
                </span>
                <textarea
                  rows={3}
                  value={customTemplate}
                  onChange={(e) => setCustomTemplate(e.target.value)}
                  placeholder="Leave blank to use the built-in grounded template..."
                  className="w-full rounded-none border border-border px-3 py-2 font-mono text-[11px]"
                />
              </label>
            </div>
          )}

          {wizardStep === 4 && (
            <div className="space-y-4 text-xs">
              <label className="block space-y-1.5">
                <span className="font-medium text-foreground">Student model name</span>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="e.g. acme-support-student-v1"
                  className="w-full rounded-none border border-border px-3 py-2 text-xs"
                />
              </label>

              <label
                className={cn(
                  'flex items-start gap-2.5 rounded-none border border-border p-3',
                  !capabilities.llamafactory && 'bg-slate-50 opacity-70'
                )}
                title={
                  capabilities.llamafactory
                    ? 'Submit LoRA training job via LLaMA-Factory once records are approved.'
                    : 'Enable LLAMAFACTORY_ENABLED=true and attach a GPU sidecar to enable auto-training.'
                }
              >
                <input
                  type="checkbox"
                  checked={capabilities.llamafactory && autoTrain}
                  disabled={!capabilities.llamafactory}
                  onChange={(e) => setAutoTrain(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium text-foreground">Auto-train student via LLaMA-Factory</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {capabilities.llamafactory
                      ? 'Automatically submits a LoRA job after dataset generation and approval.'
                      : 'Disabled: set LLAMAFACTORY_ENABLED=true to enable automatic local training.'}
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-none border border-border p-3">
                <input
                  type="checkbox"
                  checked={autoEval}
                  onChange={(e) => setAutoEval(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium text-foreground">Auto-evaluate student vs teacher</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Runs the evaluation suite against both models on the generated dataset version for side-by-side quality retention scoring.
                  </span>
                </span>
              </label>

              <div className="rounded-none border border-indigo-200 bg-indigo-50/50 p-3 text-[11px] text-indigo-900">
                All generated records enter as <strong>pending_review</strong> and are never auto-approved. Human governance review remains mandatory before training export.
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setWizardOpen(false)}
              className="rounded-none border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2">
              {wizardStep > 1 && (
                <button
                  type="button"
                  onClick={() => setWizardStep((s) => (s - 1) as 1 | 2 | 3 | 4)}
                  className="inline-flex items-center gap-1 rounded-none border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>
              )}
              {wizardStep < 4 ? (
                <button
                  type="button"
                  onClick={() => setWizardStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
                  className="inline-flex items-center gap-1 rounded-none bg-foreground px-3.5 py-1.5 text-xs font-medium text-white hover:bg-foreground/90"
                >
                  Next
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting || !teacherModelId || (!sourceDatasetId && !sourceSpaceId)}
                  onClick={() => void handleCreateJob()}
                  className="inline-flex items-center gap-1.5 rounded-none bg-foreground px-4 py-1.5 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {submitting ? 'Starting...' : 'Start Distillation Job'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && jobs.length === 0 && !wizardOpen && (
        <div className="rounded-none border border-dashed border-border bg-white p-10 text-center">
          <Database className="mx-auto h-7 w-7 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium text-foreground">
            No distillation jobs yet — turn verified data into a model you own.
          </p>
          <button
            type="button"
            onClick={() => {
              setWizardStep(1);
              setWizardOpen(true);
            }}
            className="mt-4 inline-flex items-center gap-1.5 rounded-none bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90"
          >
            <Plus className="h-3.5 w-3.5" />
            New Distillation Job
          </button>
        </div>
      )}

      {/* Job List + Detail Split */}
      {jobs.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          {/* List */}
          <div className="space-y-2.5">
            {jobs.map((job) => {
              const active = job.jobId === selectedJobId;
              const isCancellable = ['queued', 'generating', 'validating', 'training', 'evaluating'].includes(
                job.status
              );
              return (
                <div
                  key={job.jobId}
                  onClick={() => setSelectedJobId(job.jobId)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedJobId(job.jobId);
                  }}
                  className={cn(
                    'cursor-pointer rounded-none border bg-white p-4 text-xs transition-colors',
                    active ? 'border-foreground ring-1 ring-foreground/15' : 'border-border hover:bg-slate-50/70'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-foreground">{job.studentName}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {job.taskType} • {job.teacherType} • {new Date(job.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <span className={cn('rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase', statusChipClasses(job.status))}>
                      {job.status}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between text-[11px] text-oz-muted">
                    <span>
                      Progress: {job.generatedCount}/{job.targetRecordCount}
                    </span>
                    <span className="font-mono font-semibold text-oz-ink">{formatCents(job.teacherCostCents)}</span>
                  </div>

                  {job.staleMessage && (
                    <div className="mt-2 inline-flex items-center gap-1 rounded-none border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                      <AlertTriangle className="h-3 w-3" />
                      {job.staleMessage}
                    </div>
                  )}

                  {isCancellable && (
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        disabled={cancellingId === job.jobId}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCancelJob(job.jobId);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-red-300 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Square className="h-3 w-3" />
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Detail + Comparison */}
          {selectedJob && (
            <div className="space-y-4">
              <div className="space-y-4 rounded-none border border-oz-ink bg-oz-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-oz-ink">{selectedJob.studentName}</h3>
                    <div className="mt-0.5 font-mono text-[11px] text-oz-muted">{selectedJob.jobId}</div>
                  </div>
                  <span className={cn('rounded-none border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase', statusChipClasses(selectedJob.status))}>
                    {selectedJob.status}
                  </span>
                </div>

                {/* Pipeline Stage Visualization */}
                <div className="grid grid-cols-5 gap-1.5">
                  {PIPELINE_STAGES.map((stage) => {
                    const state = getStageState(selectedJob, stage.id);
                    return (
                      <div
                        key={stage.id}
                        className={cn(
                          'rounded-none border px-2 py-2 text-center text-[10px] font-medium',
                          state === 'done'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : state === 'active'
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                              : state === 'failed'
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : state === 'skipped'
                                  ? 'border-dashed border-border bg-slate-50 text-muted-foreground'
                                  : 'border-border bg-white text-muted-foreground'
                        )}
                      >
                        {stage.label}
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-none border border-border bg-slate-50/70 p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Accepted</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-700">
                      {selectedJob.acceptedCount}
                    </div>
                  </div>
                  <div className="rounded-none border border-border bg-slate-50/70 p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Rejected</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-red-700">
                      {selectedJob.rejectedCount}
                    </div>
                  </div>
                  <div className="rounded-none border border-border bg-slate-50/70 p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Duplicates</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-foreground">
                      {selectedJob.duplicateCount}
                    </div>
                  </div>
                  <div className="rounded-none border border-border bg-slate-50/70 p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Teacher Spend</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-foreground">
                      {formatCents(selectedJob.teacherCostCents)}
                    </div>
                  </div>
                </div>

                {selectedJob.staleMessage && (
                  <div className="flex items-start gap-2 rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{selectedJob.staleMessage}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {selectedJob.datasetId && (
                    <button
                      type="button"
                      onClick={() => onOpenDataset?.(selectedJob.datasetId!)}
                      className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 hover:text-indigo-700"
                    >
                      <Database className="h-3.5 w-3.5" />
                      Dataset: {selectedJob.datasetId}
                    </button>
                  )}
                  {selectedJob.finetuneJobId && (
                    <span className="font-mono text-[11px]">Fine-tune: {selectedJob.finetuneJobId}</span>
                  )}
                </div>

                {selectedJob.error && (
                  <div className="flex items-start gap-2 rounded-none border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{selectedJob.error}</span>
                  </div>
                )}
              </div>

              {/* Student vs Teacher Comparison View */}
              <div className="rounded-none border border-border bg-white p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <GitCompare className="h-4 w-4 text-muted-foreground" />
                  <span>Student vs Teacher Comparison</span>
                </div>

                {comparisonLoading && (
                  <p className="text-xs text-muted-foreground">Loading comparison metrics...</p>
                )}

                {!comparisonLoading && comparison && comparison.available ? (
                  <>
                    {comparison.summaryLine && (
                      <div className="rounded-none border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                        {comparison.summaryLine}
                      </div>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] text-muted-foreground">
                            <th className="py-2 pr-3 font-medium">Metric</th>
                            <th className="py-2 px-3 font-medium">Teacher</th>
                            <th className="py-2 px-3 font-medium">Student</th>
                            <th className="py-2 pl-3 font-medium">Retention</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {comparison.metrics.map((m) => (
                            <tr key={m.key}>
                              <td className="py-2 pr-3 text-foreground">{m.label}</td>
                              <td className="py-2 px-3 font-mono text-muted-foreground">{m.teacherScore}</td>
                              <td className="py-2 px-3 font-mono font-medium text-foreground">{m.studentScore}</td>
                              <td className="py-2 pl-3 font-mono text-emerald-700">
                                {m.retentionPct !== null ? `${m.retentionPct}%` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  !comparisonLoading && (
                    <div className="rounded-none border border-dashed border-border bg-slate-50/70 p-4 text-xs text-muted-foreground">
                      {comparison?.reason ||
                        'No evaluation comparison available yet. Enable auto-eval or run evaluations on both student and teacher models.'}
                    </div>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
