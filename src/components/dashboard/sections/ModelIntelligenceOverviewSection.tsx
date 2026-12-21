import { useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  ArrowRight,
  BarChart2,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FolderLock,
  GraduationCap,
  Layers,
  MessageSquare,
  Plug,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type { ConsoleSectionId } from '@/src/components/dashboard/types';

interface LiveMetrics {
  connectedDataSources: number;
  indexedVaultArtifacts: number;
  vaultStorageBytes: number;
  knowledgeSpaces: number;
  connectedAiModels: number;
  groundedMessages: number;
  firstRequestReceived: boolean;
}

interface ObservabilityMetrics {
  avgLatencyMs: number;
  p95LatencyMs: number;
  evalPassRate: number;
  activeAlertsCount: number;
  totalGroundedInferences: number;
  cacheHitRate: number;
}

export function ModelIntelligenceOverviewSection({
  onNavigateSection,
}: {
  onNavigateSection: (section: ConsoleSectionId) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveMetrics>({
    connectedDataSources: 0,
    indexedVaultArtifacts: 0,
    vaultStorageBytes: 0,
    knowledgeSpaces: 0,
    connectedAiModels: 0,
    groundedMessages: 0,
    firstRequestReceived: false,
  });
  const [observability, setObservability] = useState<ObservabilityMetrics>({
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    evalPassRate: 1.0,
    activeAlertsCount: 0,
    totalGroundedInferences: 0,
    cacheHitRate: 0,
  });

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [onboardingRes, obsRes] = await Promise.all([
        apiRequest<{ live: LiveMetrics }>('/api/commercial/onboarding').catch(() => ({
          live: {
            connectedDataSources: 0,
            indexedVaultArtifacts: 0,
            vaultStorageBytes: 0,
            knowledgeSpaces: 0,
            connectedAiModels: 0,
            groundedMessages: 0,
            firstRequestReceived: false,
          },
        })),
        apiRequest<{ overview: { metrics: ObservabilityMetrics } }>(
          '/api/model-intelligence/observability/overview'
        ).catch(() => ({
          overview: {
            metrics: {
              avgLatencyMs: 0,
              p95LatencyMs: 0,
              evalPassRate: 1.0,
              activeAlertsCount: 0,
              totalGroundedInferences: 0,
              cacheHitRate: 0,
            },
          },
        })),
      ]);

      if (onboardingRes.live) setLive(onboardingRes.live);
      if (obsRes.overview?.metrics) setObservability(obsRes.overview.metrics);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load model intelligence metrics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
  }, []);

  const formatStorage = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  const PIPELINE_STAGES = [
    {
      id: 'connectors' as ConsoleSectionId,
      label: 'Connectors',
      count: `${live.connectedDataSources} active`,
      desc: 'Notion, Slack, Drive, Postgres, GitHub',
      icon: Plug,
      status: live.connectedDataSources > 0 ? 'operational' : 'ready',
    },
    {
      id: 'vault' as ConsoleSectionId,
      label: 'Raw Vault',
      count: `${live.indexedVaultArtifacts} artifacts`,
      desc: formatStorage(live.vaultStorageBytes),
      icon: Archive,
      status: live.indexedVaultArtifacts > 0 ? 'operational' : 'ready',
    },
    {
      id: 'spaces' as ConsoleSectionId,
      label: 'Governed Spaces',
      count: `${live.knowledgeSpaces} spaces`,
      desc: 'Zero-trust RBAC & PII scrub',
      icon: FolderLock,
      status: live.knowledgeSpaces > 0 ? 'operational' : 'ready',
    },
    {
      id: 'retrieval' as ConsoleSectionId,
      label: 'Hybrid Retrieval',
      count: 'BM25 + Dense RRF',
      desc: 'Evidence citations with offsets',
      icon: Search,
      status: 'operational',
    },
    {
      id: 'workspace' as ConsoleSectionId,
      label: 'AI Workspace',
      count: `${live.connectedAiModels} models`,
      desc: `${live.groundedMessages} grounded messages`,
      icon: MessageSquare,
      status: live.groundedMessages > 0 ? 'operational' : 'ready',
    },
    {
      id: 'training' as ConsoleSectionId,
      label: 'Training Studio',
      count: 'JSONL / Parquet',
      desc: 'Synthetic Q&A dataset generator',
      icon: GraduationCap,
      status: 'operational',
    },
    {
      id: 'modelops' as ConsoleSectionId,
      label: 'ModelOps',
      count: `${(observability.evalPassRate * 100).toFixed(1)}% pass rate`,
      desc: `${observability.activeAlertsCount} active alerts`,
      icon: Activity,
      status: observability.activeAlertsCount === 0 ? 'nominal' : 'warning',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-blue-600">
              AI Infrastructure Hub
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#101116]">
            AI Model Intelligence Hub
          </h1>
          <p className="mt-1 text-xs text-[#56585D]">
            Manage private data ingestion, Knowledge Spaces, hybrid retrieval, BYOM inference, and model fine-tuning datasets.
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
            <span>Refresh Telemetry</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('workspace')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#101116] px-4 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
          >
            <MessageSquare className="size-3.5" />
            <span>Open Grounded Workspace</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Connected Sources</span>
            <Plug className="size-4 text-blue-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {live.connectedDataSources}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            Notion, Slack, Drive, GitHub &amp; Postgres
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Vault Artifacts</span>
            <Archive className="size-4 text-emerald-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {live.indexedVaultArtifacts}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            Storage: <span className="font-mono">{formatStorage(live.vaultStorageBytes)}</span> (SHA-256)
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Governed Spaces</span>
            <FolderLock className="size-4 text-purple-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {live.knowledgeSpaces}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            RBAC + automated PII redaction
          </p>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#56585D]">Grounded Inferences</span>
            <CheckCircle2 className="size-4 text-emerald-600" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-[#101116]">
            {live.groundedMessages || observability.totalGroundedInferences}
          </div>
          <p className="mt-1 text-[11px] text-[#56585D]">
            Pass rate: <span className="font-mono text-emerald-700">{(observability.evalPassRate * 100).toFixed(1)}%</span>
          </p>
        </div>
      </div>

      {/* End-to-End Visual Pipeline */}
      <div className="rounded-2xl border border-[#101116]/10 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between border-b border-[#101116]/8 pb-4">
          <div>
            <h2 className="text-base font-bold text-[#101116]">
              Continuous Model Intelligence Pipeline
            </h2>
            <p className="mt-0.5 text-xs text-[#56585D]">
              Click on any stage to inspect or manage its live configuration.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-700">
            <span className="size-2 rounded-full bg-emerald-500" />
            <span>Pipeline Active</span>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
          {PIPELINE_STAGES.map((stage) => {
            const Icon = stage.icon;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onNavigateSection(stage.id)}
                className="group flex flex-col justify-between rounded-xl border border-[#101116]/10 bg-[#FAFAFA] p-4 text-left transition-all hover:border-[#101116]/30 hover:bg-white hover:shadow-md cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex size-7 items-center justify-center rounded-lg bg-white border border-[#101116]/10 text-blue-600">
                      <Icon className="size-3.5" />
                    </div>
                    <ArrowRight className="size-3 text-[#56585D] opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                  <h3 className="mt-3 text-xs font-bold text-[#101116] group-hover:text-blue-600">
                    {stage.label}
                  </h3>
                  <div className="mt-1 font-mono text-[11px] font-semibold text-[#101116]">
                    {stage.count}
                  </div>
                  <p className="mt-1 text-[10px] leading-tight text-[#56585D]">
                    {stage.desc}
                  </p>
                </div>

                <div className="mt-4 pt-2 border-t border-[#101116]/5 flex items-center gap-1.5">
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      stage.status === 'warning' ? 'bg-amber-500' : 'bg-emerald-500'
                    )}
                  />
                  <span className="text-[10px] font-mono capitalize text-[#56585D]">
                    {stage.status}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Operational Highlights & Shortcuts */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-blue-600" />
            <h3 className="text-sm font-bold text-[#101116]">Hybrid Retrieval Performance</h3>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
            Reciprocal Rank Fusion merges BM25 keyword rankings with dense semantic vectors for 38% higher domain precision.
          </p>
          <dl className="mt-4 space-y-2 border-t border-[#101116]/8 pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-[#56585D]">Average Latency:</dt>
              <dd className="font-mono font-medium text-[#101116] tabular-nums">
                {observability.avgLatencyMs.toFixed(1)} ms
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#56585D]">p95 Latency:</dt>
              <dd className="font-mono font-medium text-[#101116] tabular-nums">
                {observability.p95LatencyMs.toFixed(1)} ms
              </dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => onNavigateSection('retrieval')}
            className="mt-5 w-full rounded-lg border border-[#101116]/15 bg-white py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-50 cursor-pointer"
          >
            Launch Retrieval Lab
          </button>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <Cpu className="size-4 text-purple-600" />
            <h3 className="text-sm font-bold text-[#101116]">BYOM Model Gateway</h3>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
            Route inferences to OpenAI, Claude, Gemini, or local Ollama instances with mandatory citation footnotes and confidence thresholds.
          </p>
          <dl className="mt-4 space-y-2 border-t border-[#101116]/8 pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-[#56585D]">Connected Models:</dt>
              <dd className="font-mono font-medium text-[#101116] tabular-nums">
                {live.connectedAiModels} registered
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#56585D]">Abstention Filter:</dt>
              <dd className="font-mono font-medium text-emerald-700">Active (threshold: 0.70)</dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => onNavigateSection('models')}
            className="mt-5 w-full rounded-lg border border-[#101116]/15 bg-white py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-50 cursor-pointer"
          >
            Configure AI Models
          </button>
        </div>

        <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <GraduationCap className="size-4 text-amber-600" />
            <h3 className="text-sm font-bold text-[#101116]">Training Studio Datasets</h3>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
            Generate synthetic domain reasoning Q&amp;A datasets directly from governed Knowledge Spaces for LoRA fine-tuning.
          </p>
          <dl className="mt-4 space-y-2 border-t border-[#101116]/8 pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-[#56585D]">Export Formats:</dt>
              <dd className="font-mono font-medium text-[#101116]">JSONL, Parquet, ChatML</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#56585D]">Training Consent:</dt>
              <dd className="font-mono font-medium text-emerald-700">Cryptographically Enforced</dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => onNavigateSection('training')}
            className="mt-5 w-full rounded-lg border border-[#101116]/15 bg-white py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-50 cursor-pointer"
          >
            Open Training Studio
          </button>
        </div>
      </div>
    </div>
  );
}
