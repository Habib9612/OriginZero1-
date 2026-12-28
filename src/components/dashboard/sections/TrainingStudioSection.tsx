/**
 * OriginZero Model Intelligence — Training Studio & Dataset Intelligence Dashboard Section.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCode,
  GraduationCap,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

interface DatasetRecord {
  datasetId: string;
  name: string;
  description: string;
  datasetType: string;
  status: string;
  latestVersionNumber?: number;
  recordCount?: number;
  createdAt: string;
}

interface DatasetVersion {
  versionId: string;
  versionNumber: number;
  recordCount: number;
  createdAt: string;
}

interface DatasetItemRecord {
  recordId: string;
  externalId: string;
  prompt: string;
  completion: string;
  context: string | null;
  sourceMetadata: {
    sourceFilename: string;
    governanceState: string;
    isTrainingBlocked: boolean;
  };
  qualityScores: {
    overallScore: number;
    explanation: string[];
  };
  validationStatus: 'approved' | 'rejected' | 'pending_review' | 'flagged';
}

interface KnowledgeSpace {
  spaceId: string;
  name: string;
}

interface ModelConfig {
  modelId: string;
  displayName: string;
  provider: string;
}

interface EvaluationRun {
  runId: string;
  name: string;
  modelName: string;
  status: string;
  metricsSummary: {
    passRatePct: number;
    avgAnswerCorrectness: number;
    avgFaithfulness: number;
  };
  totalCostUsd: number;
  avgLatencyMs: number;
  createdAt: string;
}

interface Recommendation {
  recommendationId: string;
  category: string;
  title: string;
  description: string;
  actionableGuidance: string;
}

interface CompatibleFinetuneModel {
  modelId: string;
  provider: string;
  modelName: string;
  displayName: string;
}

interface FinetuneJob {
  jobId: string;
  datasetId: string;
  versionId: string;
  provider: string;
  baseModel: string;
  providerJobId: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  fineTunedModel: string | null;
  registeredModelId: string | null;
  metrics: {
    trainedTokens?: number | null;
    approvedRecords?: number | null;
    trainingLoss?: number | null;
  };
  cost: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export function TrainingStudioSection() {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [spaces, setSpaces] = useState<KnowledgeSpace[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvaluationRun[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [datasetName, setDatasetName] = useState('');
  const [datasetDesc, setDatasetDesc] = useState('');
  const [datasetType, setDatasetType] = useState('qa');

  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [versions, setVersions] = useState<DatasetVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [records, setRecords] = useState<DatasetItemRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [selectedSpaceIds, setSelectedSpaceIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);

  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [evalModelId, setEvalModelId] = useState('');
  const [evalRunName, setEvalRunName] = useState('Model Benchmark Run');
  const [evaluating, setEvaluating] = useState(false);

  const [finetuneEnabled, setFinetuneEnabled] = useState(false);
  const [finetuneJobs, setFinetuneJobs] = useState<FinetuneJob[]>([]);
  const [compatibleFinetuneModels, setCompatibleFinetuneModels] = useState<CompatibleFinetuneModel[]>([]);
  const [finetuneModalOpen, setFinetuneModalOpen] = useState(false);
  const [finetuneModelId, setFinetuneModelId] = useState('');
  const [finetuneBaseModel, setFinetuneBaseModel] = useState('');
  const [finetuneSuffix, setFinetuneSuffix] = useState('');
  const [finetuneEpochs, setFinetuneEpochs] = useState('');
  const [finetuning, setFinetuning] = useState(false);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dsRes, spaceRes, modRes, runRes, recRes, ftRes] = await Promise.all([
        apiRequest<{ datasets: DatasetRecord[] }>('/api/model-intelligence/datasets'),
        apiRequest<{ spaces: KnowledgeSpace[] }>('/api/model-intelligence/spaces').catch(() => ({ spaces: [] })),
        apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch(() => ({ models: [] })),
        apiRequest<{ runs: EvaluationRun[] }>('/api/model-intelligence/evaluation/runs').catch(() => ({ runs: [] })),
        apiRequest<{ recommendations: Recommendation[] }>('/api/model-intelligence/evaluation/recommendations').catch(() => ({ recommendations: [] })),
        apiRequest<{ enabled: boolean; jobs: FinetuneJob[]; compatibleModels: CompatibleFinetuneModel[] }>(
          '/api/model-intelligence/finetuning/jobs'
        ).catch(() => ({ enabled: false, jobs: [], compatibleModels: [] })),
      ]);
      setDatasets(dsRes.datasets ?? []);
      setSpaces(spaceRes.spaces ?? []);
      setModels(modRes.models ?? []);
      setEvalRuns(runRes.runs ?? []);
      setRecommendations(recRes.recommendations ?? []);
      setFinetuneEnabled(Boolean(ftRes.enabled));
      setFinetuneJobs(ftRes.jobs ?? []);
      const compat = ftRes.compatibleModels ?? [];
      setCompatibleFinetuneModels(compat);
      if (modRes.models?.[0]) setEvalModelId((prev) => prev || modRes.models[0].modelId);
      if (compat[0]) {
        setFinetuneModelId((prev) => prev || compat[0].modelId);
        setFinetuneBaseModel((prev) => prev || compat[0].modelName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Training Studio.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll active fine-tuning jobs while any job is queued or running
  useEffect(() => {
    const activeJobs = finetuneJobs.filter((j) => j.status === 'queued' || j.status === 'running');
    if (activeJobs.length === 0 || !finetuneEnabled) return;

    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        let anySucceeded = false;
        const updates = await Promise.all(
          activeJobs.map((j) =>
            apiRequest<{ job: FinetuneJob }>(`/api/model-intelligence/finetuning/jobs/${j.jobId}`)
              .then((res) => res.job)
              .catch(() => null)
          )
        );
        if (cancelled) return;
        const valid = updates.filter((u): u is FinetuneJob => Boolean(u));
        if (valid.length === 0) return;
        setFinetuneJobs((prev) =>
          prev.map((existing) => {
            const next = valid.find((u) => u.jobId === existing.jobId);
            if (!next) return existing;
            if (existing.status !== 'succeeded' && next.status === 'succeeded') {
              anySucceeded = true;
            }
            return next;
          })
        );
        if (anySucceeded) {
          setNotice('Fine-tuning completed! The new model is now registered in Connected AI Models.');
          const modRes = await apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch(
            () => null
          );
          if (!cancelled && modRes?.models) {
            setModels(modRes.models);
          }
        }
      })();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [finetuneJobs, finetuneEnabled]);

  const loadDatasetDetail = useCallback(async (datasetId: string) => {
    try {
      const res = await apiRequest<{ dataset: DatasetRecord; versions: DatasetVersion[] }>(
        `/api/model-intelligence/datasets/${datasetId}`
      );
      setVersions(res.versions ?? []);
      const latestVer = res.versions?.[0]?.versionId;
      setActiveVersionId(latestVer ?? null);
      if (latestVer) {
        const recRes = await apiRequest<{ records: DatasetItemRecord[] }>(
          `/api/model-intelligence/datasets/${datasetId}/records?versionId=${latestVer}`
        );
        setRecords(recRes.records ?? []);
      } else {
        setRecords([]);
      }
    } catch {
      setVersions([]);
      setRecords([]);
    }
  }, []);

  useEffect(() => {
    if (activeDatasetId) {
      void loadDatasetDetail(activeDatasetId);
    }
  }, [activeDatasetId, loadDatasetDetail]);

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest('/api/model-intelligence/datasets', {
        method: 'POST',
        body: JSON.stringify({
          name: datasetName.trim(),
          description: datasetDesc.trim(),
          datasetType,
        }),
      });
      setShowCreate(false);
      setDatasetName('');
      setDatasetDesc('');
      setNotice('Dataset created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create dataset.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateVersion = async () => {
    if (!activeDatasetId || selectedSpaceIds.length === 0) return;
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/model-intelligence/datasets/${activeDatasetId}/generate`, {
        method: 'POST',
        body: JSON.stringify({
          spaceIds: selectedSpaceIds,
          maxRecords: 40,
        }),
      });
      setNotice('Dataset version successfully generated from authorized Knowledge Spaces.');
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dataset generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleUpdateRecordStatus = async (recordId: string, status: DatasetItemRecord['validationStatus']) => {
    if (!activeDatasetId) return;
    try {
      await apiRequest(`/api/model-intelligence/datasets/${activeDatasetId}/records/${recordId}`, {
        method: 'PATCH',
        body: JSON.stringify({ validationStatus: status }),
      });
      setRecords((prev) => prev.map((r) => (r.recordId === recordId ? { ...r, validationStatus: status } : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update record status.');
    }
  };

  const handleExport = (format: string) => {
    if (!activeDatasetId) return;
    const url = `/api/model-intelligence/datasets/${activeDatasetId}/export?format=${format}${activeVersionId ? `&versionId=${activeVersionId}` : ''}`;
    window.open(url, '_blank');
  };

  const handleRunEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDatasetId || !activeVersionId || !evalModelId) return;
    setEvaluating(true);
    setError(null);
    try {
      await apiRequest('/api/model-intelligence/evaluation/runs', {
        method: 'POST',
        body: JSON.stringify({
          name: evalRunName.trim() || 'Benchmark Run',
          datasetId: activeDatasetId,
          versionId: activeVersionId,
          modelId: evalModelId,
        }),
      });
      setEvalModalOpen(false);
      setNotice('Model evaluation run completed successfully.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const approvedRecordCount = records.filter((r) => r.validationStatus === 'approved').length;
  const canLaunchFinetune =
    finetuneEnabled &&
    Boolean(activeDatasetId) &&
    Boolean(activeVersionId) &&
    approvedRecordCount > 0 &&
    compatibleFinetuneModels.length > 0;
  const finetuneDisabledReason = !finetuneEnabled
    ? 'Fine-tuning is disabled (set ORIGINZERO_FINETUNING_ENABLED=true).'
    : compatibleFinetuneModels.length === 0
      ? 'Add an active OpenAI or OpenAI-compatible BYOM key in Connected AI Models.'
      : approvedRecordCount === 0
        ? 'Approve at least one dataset record before launching fine-tuning.'
        : undefined;

  const handleOpenFinetuneModal = () => {
    if (compatibleFinetuneModels.length > 0) {
      const selected =
        compatibleFinetuneModels.find((m) => m.modelId === finetuneModelId) ?? compatibleFinetuneModels[0];
      setFinetuneModelId(selected.modelId);
      setFinetuneBaseModel(selected.modelName);
    }
    setFinetuneModalOpen(true);
  };

  const handleStartFinetune = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDatasetId || !activeVersionId || !finetuneModelId) return;
    setFinetuning(true);
    setError(null);
    setNotice(null);
    try {
      const epochsNum = finetuneEpochs.trim() ? Number(finetuneEpochs.trim()) : NaN;
      const hyperparameters =
        Number.isInteger(epochsNum) && epochsNum >= 1 && epochsNum <= 50
          ? { nEpochs: epochsNum }
          : undefined;

      const res = await apiRequest<{ job: FinetuneJob }>('/api/model-intelligence/finetuning/jobs', {
        method: 'POST',
        body: JSON.stringify({
          datasetId: activeDatasetId,
          versionId: activeVersionId,
          modelId: finetuneModelId,
          baseModel: finetuneBaseModel.trim() || undefined,
          suffix: finetuneSuffix.trim() || undefined,
          hyperparameters,
        }),
      });
      setFinetuneModalOpen(false);
      setFinetuneSuffix('');
      setFinetuneEpochs('');
      setFinetuneJobs((prev) => [res.job, ...prev]);
      setNotice('Fine-tuning job submitted to provider.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start fine-tuning job.');
    } finally {
      setFinetuning(false);
    }
  };

  const handleCancelFinetuneJob = async (jobId: string) => {
    setCancellingJobId(jobId);
    setError(null);
    try {
      const res = await apiRequest<{ job: FinetuneJob }>(
        `/api/model-intelligence/finetuning/jobs/${jobId}/cancel`,
        { method: 'POST' }
      );
      setFinetuneJobs((prev) => prev.map((j) => (j.jobId === jobId ? res.job : j)));
      setNotice('Fine-tuning job cancelled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel fine-tuning job.');
    } finally {
      setCancellingJobId(null);
    }
  };

  const handleSyncFinetuneJob = async (jobId: string) => {
    try {
      const res = await apiRequest<{ job: FinetuneJob }>(
        `/api/model-intelligence/finetuning/jobs/${jobId}`
      );
      setFinetuneJobs((prev) => prev.map((j) => (j.jobId === jobId ? res.job : j)));
      if (res.job.status === 'succeeded' && res.job.registeredModelId) {
        const modRes = await apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch(
          () => null
        );
        if (modRes?.models) setModels(modRes.models);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh fine-tuning job.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Training Studio & Evaluation</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Generate governed datasets from your private knowledge, inspect source lineage, validate quality, and evaluate BYOM models.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-foreground hover:bg-slate-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90"
          >
            <Plus className="h-3.5 w-3.5" />
            New Dataset
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Recommendations Banner */}
      {recommendations.length > 0 && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-xs text-indigo-900">
            <Sparkles className="h-4 w-4 text-brand-accent" />
            <span>Improvement Recommendations ({recommendations.length})</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {recommendations.slice(0, 2).map((rec) => (
              <div key={rec.recommendationId} className="rounded-lg border border-indigo-200 bg-white p-3 text-xs space-y-1">
                <div className="font-semibold text-foreground">{rec.title}</div>
                <div className="text-muted-foreground">{rec.actionableGuidance}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Dataset Form */}
      {showCreate && (
        <form onSubmit={handleCreateDataset} className="space-y-4 rounded-xl border border-border bg-[#F8FAFC] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Create Dataset</h2>
            <button type="button" onClick={() => setShowCreate(false)} className="text-xs text-muted-foreground">Cancel</button>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Dataset Name</span>
              <input
                type="text"
                required
                value={datasetName}
                onChange={(e) => setDatasetName(e.target.value)}
                placeholder="Q4 Financial Q&A"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Dataset Type</span>
              <select
                value={datasetType}
                onChange={(e) => setDatasetType(e.target.value)}
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs"
              >
                <option value="qa">Question & Answer</option>
                <option value="instruction">Instruction Following</option>
                <option value="retrieval_eval">Retrieval Evaluation</option>
                <option value="context_qa">Context & Answer</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Description</span>
              <input
                type="text"
                value={datasetDesc}
                onChange={(e) => setDatasetDesc(e.target.value)}
                placeholder="Verified fine-tuning examples"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90"
            >
              Save Dataset
            </button>
          </div>
        </form>
      )}

      {/* Datasets List */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-1">
          <h2 className="text-sm font-semibold text-foreground">Datasets ({datasets.length})</h2>
          {datasets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-[#F8FAFC] p-6 text-center text-xs text-muted-foreground">
              No datasets created yet.
            </div>
          ) : (
            <div className="space-y-2">
              {datasets.map((d) => (
                <button
                  key={d.datasetId}
                  type="button"
                  onClick={() => setActiveDatasetId(d.datasetId)}
                  className={cn(
                    'w-full text-left rounded-xl border p-4 transition-all',
                    activeDatasetId === d.datasetId ? 'border-indigo-400 bg-indigo-50/40 shadow-subtle' : 'border-border bg-white hover:bg-slate-50'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{d.name}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                      {d.datasetType}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground line-clamp-1">{d.description || 'No description'}</p>
                  <div className="mt-3 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                    <span>Records: {d.recordCount ?? 0}</span>
                    <span>v{d.latestVersionNumber ?? 1}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dataset Workspace / Inspector */}
        <div className="rounded-xl border border-border bg-white p-5 space-y-4 lg:col-span-2">
          {!activeDatasetId ? (
            <div className="flex h-64 items-center justify-center text-xs text-muted-foreground">
              Select a dataset to generate records, inspect lineage, and run model evaluations.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Dataset Workspace</h2>
                  <p className="text-xs text-muted-foreground">Manage versions, review quality scores, and export for fine-tuning.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEvalModalOpen(true)}
                    disabled={models.length === 0 || records.length === 0}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" /> Evaluate Models
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('jsonl')}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Export JSONL
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('instruction')}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                  >
                    <FileCode className="h-3.5 w-3.5" /> Instruction
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenFinetuneModal}
                    disabled={!canLaunchFinetune}
                    title={finetuneDisabledReason}
                    className="inline-flex items-center gap-1 rounded-lg bg-foreground px-3 py-1.5 text-xs font-medium text-white hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <GraduationCap className="h-3.5 w-3.5" /> Fine-tune
                  </button>
                </div>
              </div>

              {/* Generator Panel */}
              <div className="rounded-xl border border-border bg-[#F8FAFC] p-4 space-y-3">
                <h3 className="text-xs font-semibold text-foreground">Generate Version from Knowledge Spaces</h3>
                {spaces.length === 0 ? (
                  <div className="text-xs text-muted-foreground">No Knowledge Spaces available. Create a Knowledge Space first.</div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {spaces.map((s) => {
                        const checked = selectedSpaceIds.includes(s.spaceId);
                        return (
                          <label
                            key={s.spaceId}
                            className={cn(
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs',
                              checked ? 'border-indigo-300 bg-indigo-50 text-indigo-800' : 'border-border bg-white text-foreground'
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedSpaceIds((prev) =>
                                  checked ? prev.filter((id) => id !== s.spaceId) : [...prev, s.spaceId]
                                )
                              }
                            />
                            <span>{s.name}</span>
                          </label>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      disabled={generating || selectedSpaceIds.length === 0}
                      onClick={() => void handleGenerateVersion()}
                      className="rounded-lg bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
                    >
                      {generating ? 'Generating Examples & Enforcing Governance...' : 'Generate New Dataset Version'}
                    </button>
                  </div>
                )}
              </div>

              {/* Records Inspector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-foreground">Dataset Records ({records.length})</h3>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    Versions: {versions.map((v) => `v${v.versionNumber}`).join(', ') || 'None'}
                  </div>
                </div>

                {records.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    No records generated in this version yet. Select Knowledge Spaces above and click Generate.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {records.map((r) => (
                      <div key={r.recordId} className="rounded-xl border border-border bg-[#F8FAFC] p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-muted-foreground">{r.externalId}</span>
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-brand-accent">
                              Quality: {r.qualityScores.overallScore}/100
                            </span>
                            <select
                              value={r.validationStatus}
                              onChange={(e) => void handleUpdateRecordStatus(r.recordId, e.target.value as any)}
                              className="rounded border border-border bg-white px-2 py-0.5 text-[11px]"
                            >
                              <option value="approved">Approved</option>
                              <option value="pending_review">Pending</option>
                              <option value="rejected">Rejected</option>
                              <option value="flagged">Flagged</option>
                            </select>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="font-medium text-foreground">Prompt: {r.prompt}</div>
                          <div className="text-muted-foreground">Completion: {r.completion}</div>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground border-t border-border pt-1.5">
                          <span>Source: {r.sourceMetadata.sourceFilename}</span>
                          <span>Governance: {r.sourceMetadata.governanceState}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Evaluation Runs */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Model Evaluation Runs ({evalRuns.length})</h2>
        {evalRuns.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-[#F8FAFC] p-6 text-center text-xs text-muted-foreground">
            No model evaluation benchmarks run yet.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {evalRuns.map((run) => (
              <div key={run.runId} className="rounded-xl border border-border bg-white p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-foreground">{run.name}</span>
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 uppercase">
                    {run.status}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">Model: {run.modelName}</div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border font-mono text-[11px]">
                  <div>Pass Rate: <span className="font-semibold text-foreground">{run.metricsSummary.passRatePct}%</span></div>
                  <div>Correctness: <span className="font-semibold text-foreground">{run.metricsSummary.avgAnswerCorrectness}%</span></div>
                  <div>Latency: <span className="font-semibold text-foreground">{run.avgLatencyMs}ms</span></div>
                  <div>Cost: <span className="font-semibold text-foreground">${run.totalCostUsd.toFixed(4)}</span></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fine-tuning Jobs */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Fine-tuning Jobs ({finetuneJobs.length})
          </h2>
          {!finetuneEnabled && (
            <span className="font-mono text-[10px] text-muted-foreground">
              Disabled — set ORIGINZERO_FINETUNING_ENABLED=true
            </span>
          )}
        </div>
        {finetuneJobs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-[#F8FAFC] p-6 text-center text-xs text-muted-foreground">
            {finetuneEnabled
              ? 'No fine-tuning jobs submitted yet. Approve dataset records and click Fine-tune to start training.'
              : 'Fine-tuning is currently disabled for this deployment. Export datasets as JSONL or enable ORIGINZERO_FINETUNING_ENABLED=true.'}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {finetuneJobs.map((job) => {
              const isActive = job.status === 'queued' || job.status === 'running';
              const statusClass =
                job.status === 'succeeded'
                  ? 'bg-emerald-50 text-emerald-700'
                  : job.status === 'failed'
                    ? 'bg-red-50 text-red-700'
                    : job.status === 'cancelled'
                      ? 'bg-slate-100 text-slate-600'
                      : 'bg-indigo-50 text-indigo-700';
              return (
                <div key={job.jobId} className="rounded-xl border border-border bg-white p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">{job.baseModel}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{job.provider}</div>
                    </div>
                    <span className={cn('shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] uppercase', statusClass)}>
                      {job.status}
                    </span>
                  </div>
                  {job.providerJobId && (
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      Provider ID: {job.providerJobId}
                    </div>
                  )}
                  {job.fineTunedModel && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-1.5 text-[11px] text-emerald-800">
                      <div className="font-medium break-all">{job.fineTunedModel}</div>
                      {job.registeredModelId && (
                        <div className="mt-0.5 text-[10px] text-emerald-700">
                          Registered in Connected AI Models
                        </div>
                      )}
                    </div>
                  )}
                  {job.error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                      {job.error}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 font-mono text-[10px] text-muted-foreground">
                    <div>Records: <span className="text-foreground">{job.metrics?.approvedRecords ?? '—'}</span></div>
                    <div>Cost: <span className="text-foreground">{job.cost !== null ? `$${job.cost.toFixed(4)}` : '—'}</span></div>
                  </div>
                  {isActive && (
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSyncFinetuneJob(job.jobId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                      >
                        <RefreshCw className="h-3 w-3" /> Refresh
                      </button>
                      <button
                        type="button"
                        disabled={cancellingJobId === job.jobId}
                        onClick={() => void handleCancelFinetuneJob(job.jobId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        <Square className="h-3 w-3" /> {cancellingJobId === job.jobId ? 'Cancelling...' : 'Cancel'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Fine-tune Modal */}
      {finetuneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleStartFinetune} className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl">
            <h2 className="text-base font-semibold text-foreground">Launch Fine-tuning Job</h2>
            <p className="text-xs text-muted-foreground">
              Export {approvedRecordCount} approved record{approvedRecordCount === 1 ? '' : 's'} as JSONL and train using your encrypted BYOM provider key.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">BYOM Provider Connection</span>
              <select
                value={finetuneModelId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setFinetuneModelId(nextId);
                  const match = compatibleFinetuneModels.find((m) => m.modelId === nextId);
                  if (match) setFinetuneBaseModel(match.modelName);
                }}
                className="w-full rounded-lg border border-border px-3 py-2 text-xs"
              >
                {compatibleFinetuneModels.map((m) => (
                  <option key={m.modelId} value={m.modelId}>
                    {m.displayName} ({m.provider})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Base Model</span>
              <input
                type="text"
                required
                value={finetuneBaseModel}
                onChange={(e) => setFinetuneBaseModel(e.target.value)}
                placeholder="gpt-4o-mini-2024-07-18"
                className="w-full rounded-lg border border-border px-3 py-2 text-xs font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">Suffix (optional)</span>
                <input
                  type="text"
                  maxLength={40}
                  value={finetuneSuffix}
                  onChange={(e) => setFinetuneSuffix(e.target.value)}
                  placeholder="oz-support-v1"
                  className="w-full rounded-lg border border-border px-3 py-2 text-xs"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">Epochs (optional)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={finetuneEpochs}
                  onChange={(e) => setFinetuneEpochs(e.target.value)}
                  placeholder="auto"
                  className="w-full rounded-lg border border-border px-3 py-2 text-xs"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFinetuneModalOpen(false)}
                className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={finetuning || !finetuneModelId || !finetuneBaseModel.trim()}
                className="rounded-lg bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {finetuning ? 'Submitting Job...' : 'Start Fine-tuning'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Evaluation Modal */}
      {evalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={handleRunEvaluation} className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl">
            <h2 className="text-base font-semibold text-foreground">Evaluate BYOM Model</h2>
            <p className="text-xs text-muted-foreground">Run benchmark questions from the active dataset version against a connected BYOM model.</p>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Benchmark Run Name</span>
              <input
                type="text"
                value={evalRunName}
                onChange={(e) => setEvalRunName(e.target.value)}
                className="w-full rounded-lg border border-border px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Target Model</span>
              <select
                value={evalModelId}
                onChange={(e) => setEvalModelId(e.target.value)}
                className="w-full rounded-lg border border-border px-3 py-2 text-xs"
              >
                {models.map((m) => (
                  <option key={m.modelId} value={m.modelId}>{m.displayName} ({m.provider})</option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEvalModalOpen(false)}
                className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={evaluating || !evalModelId}
                className="rounded-lg bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {evaluating ? 'Evaluating Model...' : 'Start Evaluation Run'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
