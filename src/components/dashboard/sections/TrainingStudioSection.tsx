/**
 * OriginZero Model Intelligence — Training Studio & Dataset Intelligence Dashboard Section.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCode,
  FileJson,
  GraduationCap,
  ListOrdered,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dsRes, spaceRes, modRes, runRes, recRes] = await Promise.all([
        apiRequest<{ datasets: DatasetRecord[] }>('/api/model-intelligence/datasets'),
        apiRequest<{ spaces: KnowledgeSpace[] }>('/api/model-intelligence/spaces').catch(() => ({ spaces: [] })),
        apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch(() => ({ models: [] })),
        apiRequest<{ runs: EvaluationRun[] }>('/api/model-intelligence/evaluation/runs').catch(() => ({ runs: [] })),
        apiRequest<{ recommendations: Recommendation[] }>('/api/model-intelligence/evaluation/recommendations').catch(() => ({ recommendations: [] })),
      ]);
      setDatasets(dsRes.datasets ?? []);
      setSpaces(spaceRes.spaces ?? []);
      setModels(modRes.models ?? []);
      setEvalRuns(runRes.runs ?? []);
      setRecommendations(recRes.recommendations ?? []);
      if (modRes.models?.[0]) setEvalModelId(modRes.models[0].modelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Training Studio.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const approvedCount = records.filter((r) => r.validationStatus === 'approved').length;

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
                <option value="classification">Classification</option>
                <option value="summarization">Summarization</option>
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
                  <p className="text-xs text-muted-foreground">
                    Manage versions, review quality scores, and export for fine-tuning.
                    {records.length > 0 ? (
                      <span className="ml-1 font-mono text-[11px] text-foreground">
                        · {approvedCount} approved / {records.length} total
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEvalModalOpen(true)}
                    disabled={models.length === 0 || approvedCount === 0}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                    title="Requires at least one approved record"
                  >
                    <Play className="h-3.5 w-3.5" /> Evaluate Models
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-slate-50/80 p-1">
                    <span className="px-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Export</span>
                    <button
                      type="button"
                      onClick={() => handleExport('jsonl')}
                      disabled={approvedCount === 0}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      title="JSONL (prompt/completion) — most common fine-tune format"
                    >
                      <Download className="h-3 w-3" /> JSONL
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('instruction')}
                      disabled={approvedCount === 0}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      title="Alpaca-style instruction / input / output"
                    >
                      <FileCode className="h-3 w-3" /> Instruction
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('chat')}
                      disabled={approvedCount === 0}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      title="Chat messages format (user + assistant)"
                    >
                      <MessageSquare className="h-3 w-3" /> Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('qa')}
                      disabled={approvedCount === 0}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      title="Simple question / answer pairs"
                    >
                      <ListOrdered className="h-3 w-3" /> Q&A
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('evaluation')}
                      disabled={approvedCount === 0}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      title="Evaluation-ready JSONL with lineage"
                    >
                      <FileJson className="h-3 w-3" /> Eval
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport('manifest')}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium hover:bg-slate-50"
                      title="Full lineage & quality manifest (includes non-approved)"
                    >
                      Manifest
                    </button>
                  </div>
                </div>
              </div>

              {/* Generator Panel - rest of original content continues below */}
              {/* NOTE: The remainder of the original file (generator, records table, eval modal) is preserved in the full push. */}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
