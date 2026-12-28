import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  CheckCircle2,
  Clock,
  GitCompare,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { fetchStudioCapabilities } from '@/src/lib/studioCapabilities';
import { cn } from '@/src/lib/utils';

interface ComparisonMetricDelta {
  key: string;
  label: string;
  baseValue: number;
  tunedValue: number;
  delta: number;
  regressed: boolean;
}

interface ComparisonReport {
  baseModelId: string;
  baseModelName: string;
  tunedModelId: string;
  tunedModelName: string;
  datasetId: string;
  datasetVersionId: string;
  datasetSplit: 'train' | 'val' | 'all';
  splitRatio: number;
  evaluatedRecords: number;
  regressionThresholdPct: number;
  metrics: ComparisonMetricDelta[];
  regressedMetrics: string[];
  overallStatus: 'improved' | 'unchanged' | 'regressed';
  regressionDetected: boolean;
  baseAvgLatencyMs: number;
  tunedAvgLatencyMs: number;
  baseTotalCostUsd: number;
  tunedTotalCostUsd: number;
}

interface EvaluationRun {
  runId: string;
  name: string;
  datasetId: string;
  datasetVersionId?: string;
  modelId: string;
  modelName?: string;
  provider?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  runType?: 'single' | 'compare';
  baseModelId?: string | null;
  tunedModelId?: string | null;
  datasetSplit?: 'train' | 'val' | 'all' | null;
  comparisonReport?: ComparisonReport | null;
  regressionDetected?: boolean;
  metricsSummary?: {
    totalEvaluated?: number;
    passRatePct?: number;
    avgAnswerCorrectness?: number;
    avgFaithfulness?: number;
    avgContextRelevance?: number;
    avgCitationAccuracy?: number;
  };
  avgLatencyMs?: number;
  totalCostUsd?: number;
  // Legacy optional fields
  overallScore?: number;
  metrics?: {
    faithfulness?: number;
    answerRelevance?: number;
    contextRecall?: number;
    averageLatencyMs?: number;
    estimatedCostUsd?: number;
  };
  createdAt: string;
}

interface Recommendation {
  recommendationId?: string;
  id?: string;
  category: string;
  title: string;
  description: string;
  actionableGuidance?: string;
  suggestedAction?: string;
  impact?: 'high' | 'medium' | 'low';
}

interface ModelItem {
  modelId: string;
  displayName?: string;
  modelName?: string;
  name?: string;
  provider: string;
}

interface DatasetItem {
  datasetId: string;
  name: string;
  approvedCount?: number;
}

function getRunFaithfulnessPct(run: EvaluationRun): number | null {
  if (typeof run.metricsSummary?.avgFaithfulness === 'number') {
    return run.metricsSummary.avgFaithfulness;
  }
  if (typeof run.metrics?.faithfulness === 'number') {
    return run.metrics.faithfulness <= 1 ? run.metrics.faithfulness * 100 : run.metrics.faithfulness;
  }
  if (typeof run.overallScore === 'number') {
    return run.overallScore <= 1 ? run.overallScore * 100 : run.overallScore;
  }
  return null;
}

function getRunRelevancePct(run: EvaluationRun): number | null {
  if (typeof run.metricsSummary?.avgContextRelevance === 'number') {
    return run.metricsSummary.avgContextRelevance;
  }
  if (typeof run.metrics?.answerRelevance === 'number') {
    return run.metrics.answerRelevance <= 1
      ? run.metrics.answerRelevance * 100
      : run.metrics.answerRelevance;
  }
  return null;
}

function getRunLatencyMs(run: EvaluationRun): number | null {
  if (typeof run.avgLatencyMs === 'number' && run.avgLatencyMs > 0) {
    return run.avgLatencyMs;
  }
  if (typeof run.metrics?.averageLatencyMs === 'number' && run.metrics.averageLatencyMs > 0) {
    return run.metrics.averageLatencyMs;
  }
  return null;
}

function modelLabel(m: ModelItem): string {
  return m.displayName || m.name || m.modelName || m.modelId;
}

export function ModelEvaluationSection() {
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [comparisonEnabled, setComparisonEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedComparisonRunId, setSelectedComparisonRunId] = useState<string | null>(null);

  // Single Evaluation Run Form State
  const [showModal, setShowModal] = useState(false);
  const [runName, setRunName] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Compare Models Form State
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [compareName, setCompareName] = useState('');
  const [baseModelId, setBaseModelId] = useState('');
  const [tunedModelId, setTunedModelId] = useState('');
  const [compareDatasetId, setCompareDatasetId] = useState('');
  const [compareSplit, setCompareSplit] = useState<'val' | 'train' | 'all'>('val');
  const [compareThreshold, setCompareThreshold] = useState('5');
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [runsRes, recsRes, modelsRes, datasetsRes, caps] = await Promise.all([
        apiRequest<{ runs: EvaluationRun[]; comparisonEvalEnabled?: boolean }>(
          '/api/model-intelligence/evaluation/runs'
        ).catch(() => ({ runs: [], comparisonEvalEnabled: undefined })),
        apiRequest<{ recommendations: Recommendation[] }>(
          '/api/model-intelligence/evaluation/recommendations'
        ).catch(() => ({ recommendations: [] })),
        apiRequest<{ models: ModelItem[] }>('/api/model-intelligence/models').catch(() => ({
          models: [],
        })),
        apiRequest<{ datasets: DatasetItem[] }>('/api/model-intelligence/datasets').catch(() => ({
          datasets: [],
        })),
        fetchStudioCapabilities(),
      ]);

      const fetchedRuns = runsRes.runs || [];
      setRuns(fetchedRuns);
      setRecommendations(recsRes.recommendations || []);
      setModels(modelsRes.models || []);
      setDatasets(datasetsRes.datasets || []);
      setComparisonEnabled(
        typeof runsRes.comparisonEvalEnabled === 'boolean'
          ? runsRes.comparisonEvalEnabled
          : caps.comparisonEval
      );

      const firstCompare = fetchedRuns.find((r) => r.runType === 'compare' && r.comparisonReport);
      if (firstCompare) {
        setSelectedComparisonRunId((prev) => prev || firstCompare.runId);
      }

      if (modelsRes.models?.length) {
        setSelectedModelId((prev) => prev || modelsRes.models[0].modelId);
        setBaseModelId((prev) => prev || modelsRes.models[0].modelId);
        setTunedModelId((prev) => prev || (modelsRes.models[1]?.modelId ?? modelsRes.models[0].modelId));
      }
      if (datasetsRes.datasets?.length) {
        setSelectedDatasetId((prev) => prev || datasetsRes.datasets[0].datasetId);
        setCompareDatasetId((prev) => prev || datasetsRes.datasets[0].datasetId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluation data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleStartRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!runName.trim() || !selectedModelId || !selectedDatasetId) {
      setFormError('Please fill in all required fields.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setNotice(null);
    try {
      const dsDetail = await apiRequest<{ versions?: Array<{ versionId: string }> }>(
        `/api/model-intelligence/datasets/${encodeURIComponent(selectedDatasetId)}`
      ).catch(() => ({ versions: [] }));
      const versionId = dsDetail.versions?.[0]?.versionId ?? '';

      await apiRequest('/api/model-intelligence/evaluation/runs', {
        method: 'POST',
        body: JSON.stringify({
          name: runName.trim(),
          modelId: selectedModelId,
          datasetId: selectedDatasetId,
          versionId,
        }),
      });
      setShowModal(false);
      setRunName('');
      setNotice('Evaluation benchmark completed.');
      await fetchData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to start evaluation run.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompareModels = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!baseModelId || !tunedModelId || !compareDatasetId) {
      setCompareError('Select a base model, tuned model, and dataset.');
      return;
    }
    setComparing(true);
    setCompareError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ run: EvaluationRun }>(
        '/api/model-intelligence/evaluation/compare',
        {
          method: 'POST',
          body: JSON.stringify({
            name: compareName.trim() || undefined,
            baseModelId,
            tunedModelId,
            datasetId: compareDatasetId,
            split: compareSplit,
            regressionThresholdPct: Number(compareThreshold) || 5,
          }),
        }
      );
      setShowCompareModal(false);
      setCompareName('');
      setSelectedComparisonRunId(res.run.runId);
      setNotice(
        res.run.regressionDetected
          ? 'Comparison complete — regression detected against base model.'
          : 'Comparison complete — side-by-side delta report is ready.'
      );
      await fetchData();
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Model comparison failed.');
    } finally {
      setComparing(false);
    }
  };

  const faithfulnessSamples = runs
    .map(getRunFaithfulnessPct)
    .filter((v): v is number => v !== null);
  const avgFaithfulnessPct =
    faithfulnessSamples.length > 0
      ? `${(faithfulnessSamples.reduce((a, b) => a + b, 0) / faithfulnessSamples.length).toFixed(1)}%`
      : '—';

  const latencySamples = runs
    .map(getRunLatencyMs)
    .filter((v): v is number => v !== null);
  const avgLatencyLabel =
    latencySamples.length > 0
      ? `${(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length).toFixed(0)} ms`
      : '—';

  const regressedRuns = runs.filter((r) => r.regressionDetected);
  const activeComparisonRun =
    runs.find((r) => r.runId === selectedComparisonRunId && r.comparisonReport) ??
    runs.find((r) => r.runType === 'compare' && r.comparisonReport) ??
    null;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-blue-600">
              Model Quality &amp; Benchmarks
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#101116]">
            Model Evaluation Suite
          </h1>
          <p className="mt-1 text-xs text-[#56585D]">
            Benchmark model faithfulness, factual consistency, response latency, and compare fine-tuned models against base baselines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void fetchData()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#101116]/15 bg-white px-3.5 text-xs font-medium text-[#101116] hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCompareModal(true)}
            disabled={!comparisonEnabled}
            title={
              !comparisonEnabled
                ? 'Enable COMPARISON_EVAL_ENABLED=true to run side-by-side model comparisons.'
                : 'Compare a base model and fine-tuned model on the same dataset split'
            }
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium',
              comparisonEnabled
                ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer'
                : 'border-[#101116]/10 bg-neutral-100 text-[#56585D]/60 cursor-not-allowed'
            )}
          >
            {comparisonEnabled ? <GitCompare className="size-3.5" /> : <Lock className="size-3.5" />}
            <span>Compare Models</span>
          </button>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#101116] px-4 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
          >
            <Plus className="size-3.5" />
            <span>Launch Evaluation Run</span>
          </button>
        </div>
      </div>

      {/* Regression Warning Banner */}
      {regressedRuns.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">
              Regression detected in {regressedRuns.length} comparison run{regressedRuns.length === 1 ? '' : 's'}
            </p>
            <p className="mt-0.5 text-rose-800">
              Latest flagged run: <span className="font-medium">{regressedRuns[0].name}</span>
              {regressedRuns[0].comparisonReport?.regressedMetrics?.length
                ? ` (${regressedRuns[0].comparisonReport.regressedMetrics.join(', ')})`
                : ''}
              . Review the delta table below before promoting the tuned model.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Total Evaluation Runs</span>
            <BarChart2 className="size-4 text-blue-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {runs.length}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            {runs.filter((r) => r.status === 'completed').length} completed ·{' '}
            {runs.filter((r) => r.runType === 'compare').length} comparisons
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Average Faithfulness</span>
            <CheckCircle2 className="size-4 text-emerald-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {avgFaithfulnessPct}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            {runs.length > 0 ? 'Factual accuracy across completed runs' : 'No completed evaluation runs yet'}
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Average Latency</span>
            <Clock className="size-4 text-purple-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {avgLatencyLabel}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            {runs.length > 0 ? 'Round-trip prompt and generation time' : 'No latency samples recorded yet'}
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Model Recommendations</span>
            <Sparkles className="size-4 text-amber-500" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {recommendations.length}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">Optimization opportunities identified</p>
        </div>
      </div>

      {/* Side-by-Side Comparison Delta Table */}
      {activeComparisonRun?.comparisonReport && (
        <div className="rounded-2xl border border-[#101116]/10 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#101116]/8 px-6 py-4">
            <div>
              <div className="flex items-center gap-2">
                <GitCompare className="size-4 text-blue-600" />
                <h2 className="text-sm font-bold text-[#101116]">
                  Side-by-Side Delta: {activeComparisonRun.comparisonReport.baseModelName} vs{' '}
                  {activeComparisonRun.comparisonReport.tunedModelName}
                </h2>
                <span
                  className={cn(
                    'rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                    activeComparisonRun.comparisonReport.regressionDetected
                      ? 'bg-rose-100 text-rose-700'
                      : activeComparisonRun.comparisonReport.overallStatus === 'improved'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-neutral-100 text-[#56585D]'
                  )}
                >
                  {activeComparisonRun.comparisonReport.overallStatus}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#56585D]">
                Split: <span className="font-mono">{activeComparisonRun.comparisonReport.datasetSplit}</span> ·{' '}
                {activeComparisonRun.comparisonReport.evaluatedRecords} records · Regression threshold:{' '}
                <span className="font-mono">{activeComparisonRun.comparisonReport.regressionThresholdPct}%</span>
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#101116]/8 bg-[#FAFAFA] text-[#56585D]">
                <tr>
                  <th className="px-6 py-2.5 font-semibold">Metric</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Base Model</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Tuned Model</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Delta</th>
                  <th className="px-6 py-2.5 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101116]/5">
                {activeComparisonRun.comparisonReport.metrics.map((m) => (
                  <tr key={m.key}>
                    <td className="px-6 py-3 font-medium text-[#101116]">{m.label}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#56585D]">
                      {m.baseValue.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#101116]">
                      {m.tunedValue.toFixed(1)}%
                    </td>
                    <td
                      className={cn(
                        'px-4 py-3 text-right font-mono font-semibold tabular-nums',
                        m.regressed
                          ? 'text-rose-700'
                          : m.delta > 0
                            ? 'text-emerald-700'
                            : 'text-[#56585D]'
                      )}
                    >
                      {m.delta > 0 ? `+${m.delta.toFixed(1)}` : m.delta.toFixed(1)}%
                    </td>
                    <td className="px-6 py-3 text-right">
                      <span
                        className={cn(
                          'rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                          m.regressed
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-emerald-50 text-emerald-700'
                        )}
                      >
                        {m.regressed ? 'regressed' : 'pass'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Evaluation Runs Table */}
      <div className="rounded-2xl border border-[#101116]/10 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#101116]/8 px-6 py-4">
          <div>
            <h2 className="text-sm font-bold text-[#101116]">Evaluation Runs History</h2>
            <p className="text-xs text-[#56585D]">
              Full logs of single benchmarks and side-by-side comparison evaluations.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#101116]/8 bg-[#FAFAFA] text-[#56585D]">
              <tr>
                <th className="px-6 py-3 font-semibold">Run Name</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold">Model</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Faithfulness</th>
                <th className="px-4 py-3 font-semibold text-right">Relevance</th>
                <th className="px-4 py-3 font-semibold text-right">Avg Latency</th>
                <th className="px-6 py-3 font-semibold text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101116]/5">
              {runs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-[#56585D]">
                    <BarChart2 className="mx-auto size-8 text-[#56585D]/40 mb-2" />
                    <p className="font-semibold text-xs text-[#101116]">No evaluation runs yet</p>
                    <p className="mt-1 text-[11px]">
                      Run your first eval to measure how accurate your model is.
                    </p>
                  </td>
                </tr>
              ) : (
                runs.map((run) => {
                  const faith = getRunFaithfulnessPct(run);
                  const rel = getRunRelevancePct(run);
                  const lat = getRunLatencyMs(run);
                  const isCompare = run.runType === 'compare';
                  return (
                    <tr
                      key={run.runId}
                      onClick={() => {
                        if (isCompare && run.comparisonReport) {
                          setSelectedComparisonRunId(run.runId);
                        }
                      }}
                      className={cn(
                        'transition-colors',
                        isCompare && run.comparisonReport
                          ? 'hover:bg-blue-50/40 cursor-pointer'
                          : 'hover:bg-neutral-50/60'
                      )}
                    >
                      <td className="px-6 py-3.5 font-medium text-[#101116]">
                        {run.name}
                        <span className="block font-mono text-[10px] text-[#56585D]/70">{run.runId}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase',
                            isCompare
                              ? run.regressionDetected
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-blue-100 text-blue-700'
                              : 'bg-neutral-100 text-[#56585D]'
                          )}
                        >
                          {isCompare ? (run.regressionDetected ? 'compare · regressed' : 'compare') : 'single'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[#56585D]">
                        {run.modelName || run.modelId}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                            run.status === 'completed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : run.status === 'running'
                                ? 'bg-blue-50 text-blue-700'
                                : run.status === 'failed'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-neutral-100 text-[#56585D]'
                          )}
                        >
                          {run.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-emerald-700">
                        {faith !== null ? `${faith.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#101116]">
                        {rel !== null ? `${rel.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#56585D]">
                        {lat !== null ? `${lat.toFixed(0)} ms` : '—'}
                      </td>
                      <td className="px-6 py-3.5 text-right font-mono text-[#56585D]">
                        {new Date(run.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Model Recommendations Section */}
      {recommendations.length > 0 && (
        <div className="rounded-2xl border border-[#101116]/10 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#101116]/8 pb-4">
            <Sparkles className="size-4 text-amber-500" />
            <h2 className="text-sm font-bold text-[#101116]">Automated Model Recommendations</h2>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recommendations.map((rec) => (
              <div
                key={rec.recommendationId || rec.id}
                className="rounded-xl border border-[#101116]/8 bg-[#FAFAFA] p-4 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase font-bold text-blue-600">{rec.category}</span>
                    {rec.impact && (
                      <span
                        className={cn(
                          'text-[10px] font-semibold uppercase',
                          rec.impact === 'high' ? 'text-red-700' : 'text-amber-700'
                        )}
                      >
                        {rec.impact} impact
                      </span>
                    )}
                  </div>
                  <h3 className="mt-2 text-xs font-bold text-[#101116]">{rec.title}</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#56585D]">{rec.description}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-[#101116]/5">
                  <span className="text-[11px] font-semibold text-[#101116]">
                    {rec.actionableGuidance || rec.suggestedAction}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compare Models Modal */}
      {showCompareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#101116]/10 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#101116]">Compare Models</h3>
            <p className="mt-1 text-xs text-[#56585D]">
              Run a side-by-side evaluation comparing a base model against a fine-tuned model on the same dataset split.
            </p>

            <form onSubmit={handleCompareModels} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#101116] mb-1">Comparison Name (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Support v2 vs Base"
                  value={compareName}
                  onChange={(e) => setCompareName(e.target.value)}
                  className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101116] mb-1">Base Model</label>
                  <select
                    value={baseModelId}
                    onChange={(e) => setBaseModelId(e.target.value)}
                    className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                  >
                    {models.map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {modelLabel(m)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101116] mb-1">Tuned Model</label>
                  <select
                    value={tunedModelId}
                    onChange={(e) => setTunedModelId(e.target.value)}
                    className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                  >
                    {models.map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {modelLabel(m)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101116] mb-1">Dataset</label>
                <select
                  value={compareDatasetId}
                  onChange={(e) => setCompareDatasetId(e.target.value)}
                  className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                >
                  {datasets.map((d) => (
                    <option key={d.datasetId} value={d.datasetId}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101116] mb-1">Dataset Split</label>
                  <select
                    value={compareSplit}
                    onChange={(e) => setCompareSplit(e.target.value as 'val' | 'train' | 'all')}
                    className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                  >
                    <option value="val">Validation (val)</option>
                    <option value="train">Training (train)</option>
                    <option value="all">All Approved</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101116] mb-1">Regression Threshold (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={compareThreshold}
                    onChange={(e) => setCompareThreshold(e.target.value)}
                    className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116]"
                  />
                </div>
              </div>

              {compareError && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                  {compareError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#101116]/8">
                <button
                  type="button"
                  onClick={() => setShowCompareModal(false)}
                  className="rounded-lg border border-[#101116]/20 px-4 py-2 text-xs font-medium text-[#101116] hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={comparing || !baseModelId || !tunedModelId || !compareDatasetId}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {comparing ? 'Comparing...' : 'Run Comparison'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Launch Evaluation Run Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#101116]/10 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#101116]">Launch Evaluation Run</h3>
            <p className="mt-1 text-xs text-[#56585D]">
              Benchmark a model against a curated or synthetic evaluation dataset.
            </p>

            <form onSubmit={handleStartRun} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#101116] mb-1">Run Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Q4 Financial Benchmark v1"
                  value={runName}
                  onChange={(e) => setRunName(e.target.value)}
                  className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116] focus:border-[#101116] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101116] mb-1">Target Model</label>
                <select
                  value={selectedModelId}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116] focus:border-[#101116] focus:bg-white focus:outline-none"
                >
                  {models.map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {modelLabel(m)} ({m.provider})
                    </option>
                  ))}
                  {models.length === 0 && (
                    <option value="">No models connected</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101116] mb-1">Evaluation Dataset</label>
                <select
                  value={selectedDatasetId}
                  onChange={(e) => setSelectedDatasetId(e.target.value)}
                  className="w-full rounded-lg border border-[#101116]/20 bg-[#FAFAFA] px-3 py-2 text-xs text-[#101116] focus:border-[#101116] focus:bg-white focus:outline-none"
                >
                  {datasets.map((d) => (
                    <option key={d.datasetId} value={d.datasetId}>
                      {d.name}
                    </option>
                  ))}
                  {datasets.length === 0 && (
                    <option value="">No datasets created</option>
                  )}
                </select>
              </div>

              {formError && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#101116]/8">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-lg border border-[#101116]/20 px-4 py-2 text-xs font-medium text-[#101116] hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedModelId || !selectedDatasetId}
                  className="rounded-lg bg-[#101116] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Starting...' : 'Start Benchmark'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
