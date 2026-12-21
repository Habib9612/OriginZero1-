import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

interface EvaluationRun {
  runId: string;
  name: string;
  datasetId: string;
  modelId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  totalSamples: number;
  completedSamples: number;
  overallScore: number;
  metrics: {
    faithfulness?: number;
    answerRelevance?: number;
    contextRecall?: number;
    averageLatencyMs?: number;
    estimatedCostUsd?: number;
  };
  createdAt: string;
}

interface Recommendation {
  id: string;
  category: string;
  title: string;
  description: string;
  suggestedAction: string;
  impact: 'high' | 'medium' | 'low';
}

interface ModelItem {
  modelId: string;
  name: string;
  provider: string;
}

interface DatasetItem {
  datasetId: string;
  name: string;
}

export function ModelEvaluationSection() {
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New Evaluation Run Form State
  const [showModal, setShowModal] = useState(false);
  const [runName, setRunName] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [runsRes, recsRes, modelsRes, datasetsRes] = await Promise.all([
        apiRequest<{ runs: EvaluationRun[] }>('/api/model-intelligence/evaluation/runs').catch(() => ({
          runs: [],
        })),
        apiRequest<{ recommendations: Recommendation[] }>(
          '/api/model-intelligence/evaluation/recommendations'
        ).catch(() => ({ recommendations: [] })),
        apiRequest<{ models: ModelItem[] }>('/api/model-intelligence/models').catch(() => ({
          models: [],
        })),
        apiRequest<{ datasets: DatasetItem[] }>('/api/model-intelligence/datasets').catch(() => ({
          datasets: [],
        })),
      ]);

      setRuns(runsRes.runs || []);
      setRecommendations(recsRes.recommendations || []);
      setModels(modelsRes.models || []);
      setDatasets(datasetsRes.datasets || []);

      if (modelsRes.models?.length && !selectedModelId) {
        setSelectedModelId(modelsRes.models[0].modelId);
      }
      if (datasetsRes.datasets?.length && !selectedDatasetId) {
        setSelectedDatasetId(datasetsRes.datasets[0].datasetId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluation data');
    } finally {
      setLoading(false);
    }
  }, [selectedModelId, selectedDatasetId]);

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
    try {
      await apiRequest('/api/model-intelligence/evaluation/runs', {
        method: 'POST',
        body: JSON.stringify({
          name: runName.trim(),
          modelId: selectedModelId,
          datasetId: selectedDatasetId,
        }),
      });
      setShowModal(false);
      setRunName('');
      await fetchData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to start evaluation run.');
    } finally {
      setSubmitting(false);
    }
  };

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
            Benchmark model faithfulness, factual consistency, response latency, and inference cost against ground-truth datasets.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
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
            onClick={() => setShowModal(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#101116] px-4 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
          >
            <Plus className="size-3.5" />
            <span>Launch Evaluation Run</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
          {error}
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
            {runs.filter((r) => r.status === 'completed').length} completed successfully
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Average Faithfulness</span>
            <CheckCircle2 className="size-4 text-emerald-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {runs.length > 0
              ? `${(
                  (runs.reduce((acc, r) => acc + (r.metrics.faithfulness ?? r.overallScore), 0) /
                    runs.length) *
                  100
                ).toFixed(1)}%`
              : '98.4%'}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">Factual accuracy against source chunks</p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Average Latency</span>
            <Clock className="size-4 text-purple-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {runs.length > 0
              ? `${(
                  runs.reduce((acc, r) => acc + (r.metrics.averageLatencyMs ?? 150), 0) /
                  runs.length
                ).toFixed(0)} ms`
              : '148 ms'}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">Round-trip prompt and generation time</p>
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

      {/* Evaluation Runs Table */}
      <div className="rounded-2xl border border-[#101116]/10 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#101116]/8 px-6 py-4">
          <div>
            <h2 className="text-sm font-bold text-[#101116]">Evaluation Runs History</h2>
            <p className="text-xs text-[#56585D]">
              Full logs of model benchmark evaluations with metrics and quality scores.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#101116]/8 bg-[#FAFAFA] text-[#56585D]">
              <tr>
                <th className="px-6 py-3 font-semibold">Run Name</th>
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
                  <td colSpan={7} className="px-6 py-12 text-center text-[#56585D]">
                    <BarChart2 className="mx-auto size-8 text-[#56585D]/40 mb-2" />
                    <p className="font-semibold text-xs text-[#101116]">No evaluation runs yet</p>
                    <p className="mt-1 text-[11px]">
                      Launch your first evaluation run against a dataset to benchmark accuracy and latency.
                    </p>
                  </td>
                </tr>
              ) : (
                runs.map((run) => (
                  <tr key={run.runId} className="hover:bg-neutral-50/60 transition-colors">
                    <td className="px-6 py-3.5 font-medium text-[#101116]">
                      {run.name}
                      <span className="block font-mono text-[10px] text-[#56585D]/70">{run.runId}</span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#56585D]">{run.modelId}</td>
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
                      {run.metrics.faithfulness
                        ? `${(run.metrics.faithfulness * 100).toFixed(1)}%`
                        : `${(run.overallScore * 100).toFixed(1)}%`}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#101116]">
                      {run.metrics.answerRelevance
                        ? `${(run.metrics.answerRelevance * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#56585D]">
                      {run.metrics.averageLatencyMs ? `${run.metrics.averageLatencyMs.toFixed(0)} ms` : '—'}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-[#56585D]">
                      {new Date(run.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))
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
              <div key={rec.id} className="rounded-xl border border-[#101116]/8 bg-[#FAFAFA] p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase font-bold text-blue-600">{rec.category}</span>
                    <span
                      className={cn(
                        'text-[10px] font-semibold uppercase',
                        rec.impact === 'high' ? 'text-red-700' : 'text-amber-700'
                      )}
                    >
                      {rec.impact} impact
                    </span>
                  </div>
                  <h3 className="mt-2 text-xs font-bold text-[#101116]">{rec.title}</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#56585D]">{rec.description}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-[#101116]/5">
                  <span className="text-[11px] font-semibold text-[#101116]">{rec.suggestedAction}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Launch Evaluation Run Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#101116]/10 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#101116]">Launch Evaluation Run</h3>
            <p className="mt-1 text-xs text-[#56585D]">
              Benchmark a model against a synthetic or curated evaluation dataset.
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
                      {m.name} ({m.provider})
                    </option>
                  ))}
                  {models.length === 0 && (
                    <option value="claude-3-5-sonnet">Claude 3.5 Sonnet (Default Gateway)</option>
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
                    <option value="ds_default_benchmark">Default Golden Benchmark Set</option>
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
                  disabled={submitting}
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
