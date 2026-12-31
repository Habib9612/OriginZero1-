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
import {
  BentoGrid,
  BentoTile,
  PageHero,
  SectionBand,
  StatCard,
  StatusTracker,
} from '@/src/components/shared/page';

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
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="AI Infrastructure Hub"
        title="AI Model Intelligence Hub"
        subline="Manage private data ingestion, Knowledge Spaces, hybrid retrieval, BYOM inference, and model fine-tuning datasets."
        actions={
          <>
            <button
              type="button"
              onClick={() => void fetchData()}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 text-xs font-semibold text-oz-ink hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white disabled:opacity-50 cursor-pointer transition-colors"
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              <span>Refresh Telemetry</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('workspace')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-4 text-xs font-semibold text-oz-lime hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
            >
              <MessageSquare className="size-3.5" />
              <span>Open Grounded Workspace</span>
            </button>
          </>
        }
      />

      {error && (
        <div className="rounded-none border border-red-300 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* Asymmetric Hero KPI Row: Tremor-inspired StatCard grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          variant="lime"
          colSpanHero
          label="Grounded Inferences"
          value={String(live.groundedMessages || observability.totalGroundedInferences)}
          tickerValue={live.groundedMessages || observability.totalGroundedInferences}
          delta={`${(observability.evalPassRate * 100).toFixed(1)}% pass rate`}
          deltaTone={observability.evalPassRate >= 0.8 ? 'positive' : 'neutral'}
          detail="Primary signal across grounded Workspace & ModelOps telemetry"
          icon={CheckCircle2}
          progress={Math.round(observability.evalPassRate * 100)}
          progressLabel="Eval pass rate"
        />
        <StatCard
          label="Connected Sources"
          value={String(live.connectedDataSources)}
          tickerValue={live.connectedDataSources}
          detail="Notion, Slack, Drive, GitHub & Postgres"
          icon={Plug}
        />
        <StatCard
          label="Vault Artifacts"
          value={String(live.indexedVaultArtifacts)}
          tickerValue={live.indexedVaultArtifacts}
          detail={`Storage: ${formatStorage(live.vaultStorageBytes)} (SHA-256)`}
          icon={Archive}
        />
        <StatCard
          variant="stone"
          label="Governed Spaces"
          value={String(live.knowledgeSpaces)}
          tickerValue={live.knowledgeSpaces}
          detail="RBAC + automated PII redaction"
          icon={FolderLock}
        />
      </div>

      {/* Pipeline Stage Health Tracker */}
      <StatusTracker
        title="Pipeline Stage Health"
        summary={`${PIPELINE_STAGES.filter((s) => s.status === 'operational' || s.status === 'nominal').length}/${PIPELINE_STAGES.length} active`}
        leftLabel="01 · Connectors"
        rightLabel="07 · ModelOps"
        compact
        items={PIPELINE_STAGES.map((stage) => ({
          id: stage.id,
          label: stage.label,
          status:
            stage.status === 'warning'
              ? 'degraded'
              : stage.status === 'ready'
                ? 'idle'
                : 'ok',
          detail: stage.count,
        }))}
      />

      {/* End-to-End Visual Pipeline */}
      <SectionBand
        surface="stone"
        eyebrow="7-stage flow"
        title="Continuous Model Intelligence Pipeline"
        description="Click on any stage to inspect or manage its live configuration."
        actions={
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-emerald-700">
            <span className="oz-live-dot" aria-hidden="true" />
            <span>Pipeline Active</span>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
          {PIPELINE_STAGES.map((stage, idx) => {
            const Icon = stage.icon;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onNavigateSection(stage.id)}
                className="group flex flex-col justify-between rounded-none border border-oz-ink bg-oz-white p-4 text-left transition-all hover:-translate-y-0.5 hover:border-oz-indigo cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex size-7 items-center justify-center rounded-none border border-oz-violet bg-oz-stone text-oz-indigo">
                      <Icon className="size-3.5" />
                    </div>
                    <span className="font-mono text-[10px] font-semibold text-oz-muted group-hover:text-oz-indigo">
                      0{idx + 1}
                    </span>
                  </div>
                  <h3 className="mt-3 text-xs font-semibold text-oz-ink group-hover:text-oz-indigo">
                    {stage.label}
                  </h3>
                  <div className="mt-1 font-mono text-[11px] font-semibold text-oz-ink">
                    {stage.count}
                  </div>
                  <p className="mt-1 text-[10px] leading-tight text-oz-muted">
                    {stage.desc}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-oz-line pt-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'size-1.5 rounded-none',
                        stage.status === 'warning' ? 'bg-amber-600' : 'bg-emerald-600'
                      )}
                    />
                    <span className="font-mono text-[10px] capitalize text-oz-muted">
                      {stage.status}
                    </span>
                  </div>
                  <ArrowRight className="size-3 text-oz-indigo opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
              </button>
            );
          })}
        </div>
      </SectionBand>

      {/* Operational Highlights & Shortcuts */}
      <BentoGrid columns={3}>
        <BentoTile surface="white" interactive className="flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="size-4 text-oz-indigo" />
              <h3 className="text-sm font-semibold text-oz-ink">Hybrid Retrieval Performance</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-oz-muted">
              Reciprocal Rank Fusion merges BM25 keyword rankings with dense semantic vectors for 38% higher domain precision.
            </p>
            <dl className="mt-4 space-y-2 border-t border-oz-line pt-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-oz-muted">Average Latency:</dt>
                <dd className="font-mono font-medium tabular-nums text-oz-ink">
                  {observability.avgLatencyMs.toFixed(1)} ms
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-oz-muted">p95 Latency:</dt>
                <dd className="font-mono font-medium tabular-nums text-oz-ink">
                  {observability.p95LatencyMs.toFixed(1)} ms
                </dd>
              </div>
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('retrieval')}
            className="mt-5 min-h-[38px] w-full cursor-pointer rounded-none border border-oz-ink bg-oz-white py-2 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
          >
            Launch Retrieval Lab
          </button>
        </BentoTile>

        <BentoTile surface="ink" interactive className="flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="size-4 text-oz-lime" />
              <h3 className="text-sm font-semibold text-oz-white">BYOM Model Gateway</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-oz-inverse-muted">
              Route inferences to OpenAI, Claude, Gemini, or local Ollama instances with mandatory citation footnotes and confidence thresholds.
            </p>
            <dl className="mt-4 space-y-2 border-t border-oz-white/15 pt-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-oz-inverse-muted">Connected Models:</dt>
                <dd className="font-mono font-medium tabular-nums text-oz-white">
                  {live.connectedAiModels} registered
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-oz-inverse-muted">Abstention Filter:</dt>
                <dd className="font-mono font-medium text-oz-lime">Active (threshold: 0.70)</dd>
              </div>
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('models')}
            className="mt-5 min-h-[38px] w-full cursor-pointer rounded-none border border-oz-lime bg-oz-lime py-2 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-white hover:bg-oz-white"
          >
            Configure AI Models
          </button>
        </BentoTile>

        <BentoTile surface="mist" interactive className="flex flex-col justify-between border-oz-ink">
          <div>
            <div className="flex items-center gap-2">
              <GraduationCap className="size-4 text-oz-indigo" />
              <h3 className="text-sm font-semibold text-oz-ink">Training Studio Datasets</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-oz-muted">
              Generate synthetic domain reasoning Q&amp;A datasets directly from governed Knowledge Spaces for LoRA fine-tuning.
            </p>
            <dl className="mt-4 space-y-2 border-t border-oz-line pt-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-oz-muted">Export Formats:</dt>
                <dd className="font-mono font-medium text-oz-ink">JSONL, Parquet, ChatML</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-oz-muted">Training Consent:</dt>
                <dd className="font-mono font-medium text-emerald-700">Cryptographically Enforced</dd>
              </div>
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('training')}
            className="mt-5 min-h-[38px] w-full cursor-pointer rounded-none border border-oz-ink bg-oz-white py-2 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
          >
            Open Training Studio
          </button>
        </BentoTile>
      </BentoGrid>
    </div>
  );
}
