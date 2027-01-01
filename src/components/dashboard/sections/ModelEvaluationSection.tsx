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
import {
  DataTable,
  EmptyState,
  PageHero,
  StatCard,
} from '@/src/components/shared/page';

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
        ).catch((e) => {
          console.warn('Model Evaluation failed to load runs:', e);
          return { runs: [], comparisonEvalEnabled: undefined };
        }),
        apiRequest<{ recommendations: Recommendation[] }>(
          '/api/model-intelligence/evaluation/recommendations'
        ).catch((e) => {
          console.warn('Model Evaluation failed to load recommendations:', e);
          return { recommendations: [] };
        }),
        apiRequest<{ models: ModelItem[] }>('/api/model-intelligence/models').catch((e) => {
          console.warn('Model Evaluation failed to load models:', e);
          return { models: [] };
        }),
        apiRequest<{ datasets: DatasetItem[] }>('/api/model-intelligence/datasets').catch((e) => {
          console.warn('Model Evaluation failed to load datasets:', e);
          return { datasets: [] };
        }),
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
      <PageHero
        compact
        variant="violet"
        eyebrow="Model Quality & Benchmarks"
        title="Model Evaluation Suite"
        subline="Benchmark model faithfulness, factual consistency, response latency, and compare fine-tuned models against base baselines."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchData()}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 text-xs font-semibold text-oz-ink hover:bg-oz-stone disabled:opacity-50 cursor-pointer"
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
                'inline-flex h-9 items-center gap-1.5 rounded-none border px-3.5 text-xs font-semibold',
                comparisonEnabled
                  ? 'border-oz-ink bg-oz-stone text-oz-ink hover:bg-oz-lime cursor-pointer'
                  : 'border-oz-line bg-oz-mist text-oz-muted cursor-not-allowed'
              )}
            >
              {comparisonEnabled ? <GitCompare className="size-3.5" /> : <Lock className="size-3.5" />}
              <span>Compare Models</span>
            </button>
            <button
              type="button"
              onClick={() => setShowModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-none bg-oz-ink px-4 text-xs font-semibold text-oz-lime hover:bg-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
            >
              <Plus className="size-3.5" />
              <span>Launch Evaluation Run</span>
            </button>
          </div>
        }
      />

      {/* Regression Warning Banner */}
      {regressedRuns.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-none border border-rose-300 border-l-4 border-l-rose-600 bg-rose-50 px-4 py-3 text-xs text-rose-900"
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
        <div className="rounded-none border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-none border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* Paired Hero Stats */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Average Faithfulness"
          value={avgFaithfulnessPct}
          tickerValue={
            faithfulnessSamples.length > 0
              ? faithfulnessSamples.reduce((a, b) => a + b, 0) / faithfulnessSamples.length
              : undefined
          }
          tickerDecimals={1}
          tickerSuffix="%"
          detail={runs.length > 0 ? 'Factual accuracy across completed runs' : 'No completed evaluation runs yet'}
          icon={CheckCircle2}
        />
        <StatCard
          variant="hero"
          label="Total Evaluation Runs"
          value={String(runs.length)}
          tickerValue={runs.length}
          detail={`${runs.filter((r) => r.status === 'completed').length} completed · ${runs.filter((r) => r.runType === 'compare').length} comparisons`}
          icon={BarChart2}
        />
        <StatCard
          label="Average Latency"
          value={avgLatencyLabel}
          tickerValue={
            latencySamples.length > 0
              ? latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length
              : undefined
          }
          tickerSuffix=" ms"
          detail={runs.length > 0 ? 'Round-trip prompt and generation time' : 'No latency samples recorded yet'}
          icon={Clock}
        />
        <StatCard
          variant="stone"
          label="Model Recommendations"
          value={String(recommendations.length)}
          tickerValue={recommendations.length}
          detail="Optimization opportunities identified"
          icon={Sparkles}
        />
      </div>

      {/* Side-by-Side Comparison Delta Table */}
      {activeComparisonRun?.comparisonReport && (
        <DataTable
          eyebrow="Comparison delta"
          title={
            <span className="inline-flex flex-wrap items-center gap-2">
              <GitCompare className="size-4 text-oz-indigo" />
              <span>
                Side-by-Side Delta: {activeComparisonRun.comparisonReport.baseModelName} vs{' '}
                {activeComparisonRun.comparisonReport.tunedModelName}
              </span>
              <span
                className={cn(
                  'rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                  activeComparisonRun.comparisonReport.regressionDetected
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : activeComparisonRun.comparisonReport.overallStatus === 'improved'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-oz-line bg-oz-mist text-oz-muted'
                )}
              >
                {activeComparisonRun.comparisonReport.overallStatus}
              </span>
            </span>
          }
          toolbar={
            <span className="font-mono text-[11px] text-oz-muted">
              Split: {activeComparisonRun.comparisonReport.datasetSplit} ·{' '}
              {activeComparisonRun.comparisonReport.evaluatedRecords} records · threshold{' '}
              {activeComparisonRun.comparisonReport.regressionThresholdPct}%
            </span>
          }
          className="border-oz-ink"
        >
          <table className="w-full text-left text-xs">
            <thead className="border-b border-oz-line bg-oz-mist text-oz-muted">
              <tr>
                <th className="px-6 py-2.5 font-semibold">Metric</th>
                <th className="px-4 py-2.5 font-semibold text-right">Base Model</th>
                <th className="px-4 py-2.5 font-semibold text-right">Tuned Model</th>
                <th className="px-4 py-2.5 font-semibold text-right">Delta</th>
                <th className="px-6 py-2.5 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-oz-line">
              {activeComparisonRun.comparisonReport.metrics.map((m) => (
                <tr key={m.key}>
                  <td className="px-6 py-3 font-medium text-oz-ink">{m.label}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-oz-muted">
                    {m.baseValue.toFixed(1)}%
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-oz-ink">
                    {m.tunedValue.toFixed(1)}%
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right font-mono font-semibold tabular-nums',
                      m.regressed
                        ? 'text-rose-700'
                        : m.delta > 0
                          ? 'text-emerald-700'
                          : 'text-oz-muted'
                    )}
                  >
                    {m.delta > 0 ? `+${m.delta.toFixed(1)}` : m.delta.toFixed(1)}%
                  </td>
                  <td className="px-6 py-3 text-right">
                    <span
                      className={cn(
                        'rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                        m.regressed
                          ? 'border-rose-300 bg-rose-50 text-rose-800'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      )}
                    >
                      {m.regressed ? 'regressed' : 'pass'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      )}

      {/* Evaluation Runs Table */}
      <DataTable
        eyebrow="Benchmark log"
        title="Evaluation Runs History"
        count={runs.length}
        toolbar={
          <span className="text-xs text-oz-muted">
            Single benchmarks and side-by-side comparison evaluations.
          </span>
        }
        className="border-oz-ink"
      >
        <table className="w-full text-left text-xs">
          <thead className="border-b border-oz-line bg-oz-mist text-oz-muted">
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
          <tbody className="divide-y divide-oz-line">
            {runs.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-0">
                  <EmptyState
                    icon={BarChart2}
                    title="No evaluation runs yet"
                    description="Run your first eval to measure how accurate your model is."
                    className="border-0"
                  />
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
                    <td className="px-6 py-3.5 font-medium text-oz-ink">
                      {run.name}
                      <span className="block font-mono text-[10px] text-oz-muted">{run.runId}</span>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={cn(
                          'rounded-none border px-1.5 py-0.5 font-mono text-[10px] uppercase',
                          isCompare
                            ? run.regressionDetected
                              ? 'border-rose-300 bg-rose-50 text-rose-800'
                              : 'border-oz-indigo bg-oz-stone text-oz-indigo'
                            : 'border-oz-line bg-oz-mist text-oz-muted'
                        )}
                      >
                        {isCompare ? (run.regressionDetected ? 'compare · regressed' : 'compare') : 'single'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-oz-muted">
                      {run.modelName || run.modelId}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-none border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                          run.status === 'completed'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : run.status === 'running'
                              ? 'border-oz-indigo bg-oz-stone text-oz-indigo'
                              : run.status === 'failed'
                                ? 'border-rose-300 bg-rose-50 text-rose-800'
                                : 'border-oz-line bg-oz-mist text-oz-muted'
                        )}
                      >
                        {run.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {faith !== null ? `${faith.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-oz-ink">
                      {rel !== null ? `${rel.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-oz-muted">
                      {lat !== null ? `${lat.toFixed(0)} ms` : '—'}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-oz-muted">
                      {new Date(run.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </DataTable>

      {/* Model Recommendations Section */}
      {recommendations.length > 0 && (
        <div className="rounded-none border border-oz-ink bg-oz-white p-6">
          <div className="flex items-center gap-2 border-b border-oz-line pb-4">
            <Sparkles className="size-4 text-oz-indigo" />
            <h2 className="text-sm font-bold text-oz-ink">Automated Model Recommendations</h2>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recommendations.map((rec) => (
              <div
                key={rec.recommendationId || rec.id}
                className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-stone p-4 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase font-bold text-oz-indigo">{rec.category}</span>
                    {rec.impact && (
                      <span
                        className={cn(
                          'text-[10px] font-semibold uppercase',
                          rec.impact === 'high' ? 'text-rose-700' : 'text-amber-700'
                        )}
                      >
                        {rec.impact} impact
                      </span>
                    )}
                  </div>
                  <h3 className="mt-2 text-xs font-bold text-oz-ink">{rec.title}</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-oz-muted">{rec.description}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-oz-line">
                  <span className="text-[11px] font-semibold text-oz-ink">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <div className="w-full max-w-md rounded-none border border-oz-ink bg-oz-white p-6">
            <h3 className="text-lg font-bold text-oz-ink">Compare Models</h3>
            <p className="mt-1 text-xs text-oz-muted">
              Run a side-by-side evaluation comparing a base model against a fine-tuned model on the same dataset split.
            </p>

            <form onSubmit={handleCompareModels} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-oz-ink mb-1">Comparison Name (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Support v2 vs Base"
                  value={compareName}
                  onChange={(e) => setCompareName(e.target.value)}
                  className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-oz-ink mb-1">Base Model</label>
                  <select
                    value={baseModelId}
                    onChange={(e) => setBaseModelId(e.target.value)}
                    className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
                  >
                    {models.map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {modelLabel(m)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-oz-ink mb-1">Tuned Model</label>
                  <select
                    value={tunedModelId}
                    onChange={(e) => setTunedModelId(e.target.value)}
                    className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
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
                <label className="block text-xs font-semibold text-oz-ink mb-1">Dataset</label>
                <select
                  value={compareDatasetId}
                  onChange={(e) => setCompareDatasetId(e.target.value)}
                  className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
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
                  <label className="block text-xs font-semibold text-oz-ink mb-1">Dataset Split</label>
                  <select
                    value={compareSplit}
                    onChange={(e) => setCompareSplit(e.target.value as 'val' | 'train' | 'all')}
                    className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
                  >
                    <option value="val">Validation (val)</option>
                    <option value="train">Training (train)</option>
                    <option value="all">All Approved</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-oz-ink mb-1">Regression Threshold (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={compareThreshold}
                    onChange={(e) => setCompareThreshold(e.target.value)}
                    className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink"
                  />
                </div>
              </div>

              {compareError && (
                <p className="rounded-none border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                  {compareError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-oz-line">
                <button
                  type="button"
                  onClick={() => setShowCompareModal(false)}
                  className="rounded-none border border-oz-line px-4 py-2 text-xs font-medium text-oz-ink hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={comparing || !baseModelId || !tunedModelId || !compareDatasetId}
                  className="rounded-none bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <div className="w-full max-w-md rounded-none border border-oz-ink bg-oz-white p-6">
            <h3 className="text-lg font-bold text-oz-ink">Launch Evaluation Run</h3>
            <p className="mt-1 text-xs text-oz-muted">
              Benchmark a model against a curated or synthetic evaluation dataset.
            </p>

            <form onSubmit={handleStartRun} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-oz-ink mb-1">Run Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Q4 Financial Benchmark v1"
                  value={runName}
                  onChange={(e) => setRunName(e.target.value)}
                  className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink focus:border-oz-line focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-oz-ink mb-1">Target Model</label>
                <select
                  value={selectedModelId}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink focus:border-oz-line focus:bg-white focus:outline-none"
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
                <label className="block text-xs font-semibold text-oz-ink mb-1">Evaluation Dataset</label>
                <select
                  value={selectedDatasetId}
                  onChange={(e) => setSelectedDatasetId(e.target.value)}
                  className="w-full rounded-none border border-oz-line bg-oz-mist px-3 py-2 text-xs text-oz-ink focus:border-oz-line focus:bg-white focus:outline-none"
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
                <p className="rounded-none border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-oz-line">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-none border border-oz-line px-4 py-2 text-xs font-medium text-oz-ink hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedModelId || !selectedDatasetId}
                  className="rounded-none bg-oz-ink px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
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
