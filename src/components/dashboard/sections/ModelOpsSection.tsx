/**
 * OriginZero Model Intelligence — Phase 8 Continuous Intelligence,
 * AI Observability & ModelOps Dashboard Section.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  DollarSign,
  Eye,
  Gauge,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

type TabId = 'overview' | 'monitoring' | 'traces' | 'alerts' | 'diagnostics' | 'readiness' | 'settings';

interface ModelPerfItem {
  modelId: string | null;
  provider: string;
  modelName: string;
  requestVolume: number;
  successCount: number;
  errorCount: number;
  successRatePct: number;
  errorRatePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgRetrievalLatencyMs: number;
  avgInferenceLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  configuredCostUsd: number;
  estimatedCostUsd: number;
  costSource: string;
  evalRunCount: number;
  latestPassRatePct: number | null;
  avgFaithfulness: number | null;
  avgCitationAccuracy: number | null;
  abstentionRatePct: number | null;
  degradationDetected: boolean;
  degradationReason: string | null;
}

interface DriftFinding {
  category: string;
  severity: 'info' | 'warning' | 'critical';
  code: string;
  title: string;
  description: string;
  resourceType: string;
  resourceId: string;
}

interface DriftReport {
  driftId: string;
  status: 'healthy' | 'warning' | 'critical';
  freshnessScore: number;
  qualityScore: number;
  knowledgeScore: number;
  governanceScore: number;
  staleResourcesCount: number;
  failedSyncsCount: number;
  extractionFailuresCount: number;
  emptyDocsCount: number;
  outdatedChunksCount: number;
  missingEmbeddingsCount: number;
  brokenEvidenceCount: number;
  revokedAccessCount: number;
  trainingBlockedCount: number;
  findings: DriftFinding[];
  createdAt: string;
}

interface OverviewPayload {
  generatedAt: string;
  systemHealth: {
    status: 'healthy' | 'degraded' | 'critical';
    openAlertsCritical: number;
    openAlertsWarning: number;
    totalTraces24h: number;
    traceErrorRatePct: number;
    avgPipelineLatencyMs: number;
  };
  connectors: {
    total: number;
    connected: number;
    failed: number;
    staleCount: number;
    recentJobs: Array<{
      jobId: string;
      connectorId: string;
      status: string;
      failedCount: number;
      completedAt: string | null;
    }>;
  };
  retrieval: {
    totalRuns: number;
    cacheHitRatePct: number;
    degradedLexicalRatePct: number;
    avgLatencyMs: number;
    totalChunks: number;
    activeChunks: number;
    missingEmbeddingsCount: number;
    totalEvidenceRecords: number;
  };
  dataFreshnessAndQuality: {
    latestDriftReport: DriftReport | null;
    temporalMonitorsCount: number;
    temporalRecentChangesCount: number;
    extractionFailedCount: number;
    extractionTotalCount: number;
    trainingBlockedDocsCount: number;
    excludedDocsCount: number;
  };
  models: ModelPerfItem[];
  costIntelligence: {
    totalConfiguredCostUsd: number;
    totalEstimatedCostUsd: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    embeddingCostUsd: number;
    evaluationCostUsd: number;
    byProvider: Array<{
      provider: string;
      costUsd: number;
      costSource: string;
      tokens: number;
      requests: number;
    }>;
  };
  recentEvaluations: Array<{
    runId: string;
    name: string;
    provider: string;
    modelName: string;
    passRatePct: number;
    avgFaithfulness: number;
    avgCitationAccuracy: number;
    avgLatencyMs: number;
    totalCostUsd: number;
    createdAt: string;
  }>;
}

interface TraceRecord {
  traceId: string;
  correlationId: string;
  operationType: string;
  status: 'ok' | 'error';
  errorCategory: string | null;
  errorMessage: string | null;
  provider: string | null;
  modelName: string | null;
  retrievalStrategy: string | null;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
  costSource: string;
  durationMs: number;
  evidenceRefs: string[];
  createdAt: string;
}

interface SpanRecord {
  spanId: string;
  spanName: string;
  operationStage: string;
  status: 'ok' | 'error';
  durationMs: number;
  errorMessage: string | null;
  attributes: Record<string, unknown>;
}

interface MonitoringRule {
  ruleId: string;
  name: string;
  ruleType: string;
  scheduleCadence: string;
  datasetId: string | null;
  datasetVersionId: string | null;
  modelId: string | null;
  connectorId: string | null;
  isEnabled: boolean;
  thresholds: Record<string, number>;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

interface MonitoringRun {
  runId: string;
  ruleId: string;
  triggerReason: string;
  status: string;
  checksExecuted: number;
  breachesDetected: number;
  evalRunId: string | null;
  summary: {
    breaches: Array<{ metricName: string; thresholdValue: number; actualValue: number; message: string }>;
  };
  startedAt: string;
}

interface AlertItem {
  alertId: string;
  sourceComponent: string;
  severity: 'info' | 'warning' | 'critical';
  status: 'open' | 'acknowledged' | 'resolved';
  title: string;
  description: string;
  metricName: string | null;
  thresholdValue: number | null;
  actualValue: number | null;
  diagnosticReportId: string | null;
  createdAt: string;
}

interface DiagnosticReport {
  diagnosticId: string;
  problemSummary: string;
  affectedComponent: string;
  likelyCause: string;
  confidenceLevel: 'high' | 'medium' | 'low';
  supportingEvidence: Array<{ source: string; recordId: string; summary: string }>;
  recommendedAction: string;
  deterministicRulesMatched: string[];
  createdAt: string;
}

interface ObservabilitySettings {
  traceRetentionDays: number;
  metricRetentionDays: number;
  storePromptPreviews: boolean;
  notificationPreferences: {
    dashboardEnabled: boolean;
    emailEnabled: boolean;
    emailRecipients: string[];
    webhookEnabled: boolean;
    webhookUrl: string | null;
    minSeverity: 'info' | 'warning' | 'critical';
  };
}

interface ProductionReadinessPayload {
  generatedAt: string;
  overallStatus: 'ready' | 'degraded' | 'not_ready';
  app: {
    name: string;
    version: string;
    nodeVersion: string;
    environment: string;
    uptimeSeconds: number;
  };
  database: {
    driver: 'sqlite' | 'postgres';
    healthy: boolean;
    latencyMs: number;
    latestMigrationVersion: number;
    expectedMigrationVersion: number;
    migrationStatus: 'current' | 'behind' | 'unknown';
    error?: string;
  };
  storage: {
    driver: 'local' | 's3';
    vaultRootConfigured: boolean;
    s3BucketConfigured: boolean;
    lastIntegrityCheck: {
      checkedAt: string;
      healthy: boolean;
      totalFilesScanned: number;
      corruptedCount: number;
      missingCount: number;
    } | null;
  };
  schedulers: {
    connectorSchedulerRunning: boolean;
    monitoringSchedulerRunning: boolean;
  };
  queues: {
    connectorSyncPending: number;
    connectorSyncRunning: number;
    connectorSyncFailed: number;
    indexingPending: number;
    indexingRunning: number;
    indexingFailed: number;
  };
  providers: {
    totalConfiguredModels: number;
    activeModels: number;
    byProvider: Array<{ provider: string; count: number }>;
    embeddingProvider: string;
    encryptionKeyConfigured: boolean;
  };
  backups: {
    lastBackupAt: string | null;
    lastBackupId: string | null;
    lastBackupDriver: string | null;
    lastBackupIntegrityPassed: boolean | null;
    lastBackupSizeBytes: number | null;
    lastRestoreTestAt: string | null;
    lastRestoreTestPassed: boolean | null;
    retainedBackupCount: number;
  };
  warnings: string[];
}

interface FinetuneJobSummary {
  jobId: string;
  provider: string;
  baseModel: string;
  adapterName?: string | null;
  status: string;
  cost: number | null;
  error: string | null;
  errorHint?: string | null;
  metrics?: {
    trainedTokens?: number | null;
    costSource?: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

function formatElapsedTime(createdAt: string, updatedAt: string, status: string): string {
  const start = new Date(createdAt).getTime();
  const end =
    status === 'queued' || status === 'running'
      ? Date.now()
      : new Date(updatedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '—';
  const secs = Math.floor((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'healthy' || status === 'ok' || status === 'passed' || status === 'resolved' || status === 'completed' || status === 'succeeded'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : status === 'critical' || status === 'error' || status === 'failed' || status === 'open' || status === 'breached'
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-amber-200 bg-amber-50 text-amber-700';
  return (
    <span className={cn('inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium uppercase', tone)}>
      {status}
    </span>
  );
}

export function ModelOpsSection({ selectedProjectId }: { selectedProjectId?: string }) {
  const [tab, setTab] = useState<TabId>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [traces, setTraces] = useState<TraceRecord[]>([]);
  const [rules, setRules] = useState<MonitoringRule[]>([]);
  const [runs, setRuns] = useState<MonitoringRun[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticReport[]>([]);
  const [settings, setSettings] = useState<ObservabilitySettings | null>(null);
  const [readiness, setReadiness] = useState<ProductionReadinessPayload | null>(null);
  const [readinessForbidden, setReadinessForbidden] = useState(false);
  const [finetuneJobs, setFinetuneJobs] = useState<FinetuneJobSummary[]>([]);

  // Filters
  const [traceOpFilter, setTraceOpFilter] = useState('');
  const [traceStatusFilter, setTraceStatusFilter] = useState('');
  const [traceCorrelationFilter, setTraceCorrelationFilter] = useState('');
  const [alertStatusFilter, setAlertStatusFilter] = useState('');

  // Trace Detail Drawer
  const [selectedTrace, setSelectedTrace] = useState<{ trace: TraceRecord; spans: SpanRecord[] } | null>(null);

  // Rule creation form
  const [showCreateRule, setShowCreateRule] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState('drift');
  const [ruleCadence, setRuleCadence] = useState('daily');
  const [ruleMinFaithfulness, setRuleMinFaithfulness] = useState('75');
  const [ruleMinFreshness, setRuleMinFreshness] = useState('80');
  const [ruleMaxLatency, setRuleMaxLatency] = useState('4000');

  // Settings form state
  const [retDays, setRetDays] = useState('30');
  const [metricDays, setMetricDays] = useState('90');
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [minSeverity, setMinSeverity] = useState<'info' | 'warning' | 'critical'>('warning');
  const [busyAction, setBusyAction] = useState(false);

  const pq = selectedProjectId ? `?projectId=${encodeURIComponent(selectedProjectId)}` : '';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, trRes, ruRes, rnRes, alRes, dgRes, stRes] = await Promise.all([
        apiRequest<{ overview: OverviewPayload }>(`/api/model-intelligence/observability/overview${pq}`),
        apiRequest<{ traces: TraceRecord[] }>(
          `/api/model-intelligence/observability/traces?limit=40${
            traceOpFilter ? `&operationType=${encodeURIComponent(traceOpFilter)}` : ''
          }${traceStatusFilter ? `&status=${encodeURIComponent(traceStatusFilter)}` : ''}${
            traceCorrelationFilter ? `&correlationId=${encodeURIComponent(traceCorrelationFilter)}` : ''
          }`
        ),
        apiRequest<{ rules: MonitoringRule[] }>('/api/model-intelligence/monitoring/rules'),
        apiRequest<{ runs: MonitoringRun[] }>('/api/model-intelligence/monitoring/runs?limit=30'),
        apiRequest<{ alerts: AlertItem[] }>(
          `/api/model-intelligence/alerts${alertStatusFilter ? `?status=${encodeURIComponent(alertStatusFilter)}` : ''}`
        ),
        apiRequest<{ reports: DiagnosticReport[] }>('/api/model-intelligence/diagnostics?limit=25'),
        apiRequest<{ settings: ObservabilitySettings }>('/api/model-intelligence/observability/settings'),
      ]);
      try {
        const rdRes = await apiRequest<{ readiness: ProductionReadinessPayload }>(
          '/api/model-intelligence/observability/readiness'
        );
        setReadiness(rdRes.readiness);
        setReadinessForbidden(false);
      } catch {
        setReadiness(null);
        setReadinessForbidden(true);
      }
      setOverview(ovRes.overview);
      setTraces(trRes.traces || []);
      setRules(ruRes.rules || []);
      setRuns(rnRes.runs || []);
      setAlerts(alRes.alerts || []);
      setDiagnostics(dgRes.reports || []);
      try {
        const ftRes = await apiRequest<{ jobs: FinetuneJobSummary[] }>(
          '/api/model-intelligence/finetuning/jobs'
        );
        setFinetuneJobs(ftRes.jobs || []);
      } catch {
        setFinetuneJobs([]);
      }
      if (stRes.settings) {
        setSettings(stRes.settings);
        setRetDays(String(stRes.settings.traceRetentionDays));
        setMetricDays(String(stRes.settings.metricRetentionDays));
        setWebhookEnabled(stRes.settings.notificationPreferences.webhookEnabled);
        setWebhookUrl(stRes.settings.notificationPreferences.webhookUrl ?? '');
        setMinSeverity(stRes.settings.notificationPreferences.minSeverity);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ModelOps telemetry.');
    } finally {
      setLoading(false);
    }
  }, [pq, traceOpFilter, traceStatusFilter, traceCorrelationFilter, alertStatusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInspectTrace = async (traceId: string) => {
    try {
      const detail = await apiRequest<{ trace: TraceRecord; spans: SpanRecord[] }>(
        `/api/model-intelligence/observability/traces/${encodeURIComponent(traceId)}`
      );
      setSelectedTrace(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load trace detail.');
    }
  };

  const handleRunDriftScan = async () => {
    setBusyAction(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{ report: DriftReport }>('/api/model-intelligence/monitoring/drift/analyze', {
        method: 'POST',
        body: JSON.stringify({ projectId: selectedProjectId || null, staleThresholdHours: 24 }),
      });
      setNotice(`Freshness & drift scan finished (status: ${res.report.status}, freshness: ${res.report.freshnessScore}%).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Drift scan failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRunDiagnostics = async (alertId?: string) => {
    setBusyAction(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{ report: DiagnosticReport }>('/api/model-intelligence/diagnostics/analyze', {
        method: 'POST',
        body: JSON.stringify({ projectId: selectedProjectId || null, alertId: alertId ?? null, lookbackHours: 48 }),
      });
      setNotice(`Diagnostic completed (${res.report.affectedComponent} · confidence: ${res.report.confidenceLevel}).`);
      setTab('diagnostics');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Diagnostics run failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    setBusyAction(true);
    setError(null);
    try {
      await apiRequest('/api/model-intelligence/monitoring/rules', {
        method: 'POST',
        body: JSON.stringify({
          name: ruleName.trim(),
          ruleType,
          scheduleCadence: ruleCadence,
          thresholds: {
            minFaithfulness: Number(ruleMinFaithfulness) || undefined,
            minFreshnessScore: Number(ruleMinFreshness) || undefined,
            maxLatencyMs: Number(ruleMaxLatency) || undefined,
          },
        }),
      });
      setShowCreateRule(false);
      setRuleName('');
      setNotice('Monitoring rule created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create monitoring rule.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleTriggerRule = async (ruleId: string) => {
    setBusyAction(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: MonitoringRun }>(
        `/api/model-intelligence/monitoring/rules/${encodeURIComponent(ruleId)}/run`,
        { method: 'POST' }
      );
      setNotice(`Rule executed (${res.run.status}, ${res.run.breachesDetected} breach(es)).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rule execution failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setBusyAction(true);
    try {
      await apiRequest(`/api/model-intelligence/monitoring/rules/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE',
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete monitoring rule.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAlertAction = async (alertId: string, action: 'acknowledge' | 'resolve') => {
    setBusyAction(true);
    try {
      await apiRequest(`/api/model-intelligence/alerts/${encodeURIComponent(alertId)}/${action}`, {
        method: 'POST',
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} alert.`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setError(null);
    try {
      await apiRequest('/api/model-intelligence/observability/settings', {
        method: 'PUT',
        body: JSON.stringify({
          traceRetentionDays: Number(retDays) || 30,
          metricRetentionDays: Number(metricDays) || 90,
          notificationPreferences: {
            webhookEnabled,
            webhookUrl: webhookUrl.trim() || null,
            minSeverity,
          },
        }),
      });
      setNotice('Retention and alerting preferences updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings.');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePruneTraces = async () => {
    setBusyAction(true);
    try {
      const res = await apiRequest<{ deletedCount: number }>('/api/model-intelligence/observability/prune', {
        method: 'POST',
      });
      setNotice(`Retention prune removed ${res.deletedCount} expired trace(s).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prune expired traces.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleVerifyBackups = async (createSnapshot: boolean) => {
    setBusyAction(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/model-intelligence/observability/backups/verify', {
        method: 'POST',
        body: JSON.stringify({ verifyVault: true, createSnapshot }),
      });
      setNotice(createSnapshot ? 'Snapshot created and Raw Vault integrity verified.' : 'Raw Vault integrity verified.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify backups or storage integrity.');
    } finally {
      setBusyAction(false);
    }
  };

  const sys = overview?.systemHealth;
  const drift = overview?.dataFreshnessAndQuality.latestDriftReport;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              ModelOps & AI Observability
            </h1>
            {sys && <StatusBadge status={sys.status} />}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Unified traces, continuous evaluations, freshness drift, cost intelligence, alerts, and deterministic diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void handleRunDriftScan()}
            className="inline-flex items-center gap-2 rounded-none border border-border bg-white px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted/50 cursor-pointer disabled:opacity-50"
          >
            <Clock className="size-3.5 text-brand-accent" />
            Run Freshness Scan
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void handleRunDiagnostics()}
            className="inline-flex items-center gap-2 rounded-none border border-border bg-white px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted/50 cursor-pointer disabled:opacity-50"
          >
            <Stethoscope className="size-3.5 text-brand-accent" />
            Run Diagnostics
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="inline-flex items-center gap-2 rounded-none bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
        </div>
      </div>

      {/* Notices */}
      {error && (
        <div className="flex items-center justify-between rounded-none border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 cursor-pointer">
            <X className="size-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-none border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {(
          [
            { id: 'overview', label: 'System & Cost Overview', icon: Gauge },
            { id: 'monitoring', label: `Monitoring & Drift (${rules.length})`, icon: Activity },
            { id: 'traces', label: `Trace Explorer (${traces.length})`, icon: Search },
            { id: 'alerts', label: `Alerts (${alerts.filter((a) => a.status !== 'resolved').length})`, icon: Bell },
            { id: 'diagnostics', label: `Diagnostics (${diagnostics.length})`, icon: Stethoscope },
            { id: 'readiness', label: 'Readiness & Backups', icon: ShieldCheck },
            { id: 'settings', label: 'Retention & Channels', icon: Settings },
          ] as Array<{ id: TabId; label: string; icon: typeof Gauge }>
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-none px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              )}
            >
              <Icon className="size-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          {/* 1. System Health KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-none border border-border bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>24h Pipeline Traces</span>
                <Activity className="size-4 text-brand-accent" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
                {overview.systemHealth.totalTraces24h}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                Error rate: {overview.systemHealth.traceErrorRatePct}% · Avg {overview.systemHealth.avgPipelineLatencyMs}ms
              </div>
            </div>

            <div className="rounded-none border border-border bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Open Alerts</span>
                <ShieldAlert className="size-4 text-amber-600" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
                {overview.systemHealth.openAlertsCritical + overview.systemHealth.openAlertsWarning}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                {overview.systemHealth.openAlertsCritical} critical · {overview.systemHealth.openAlertsWarning} warning
              </div>
            </div>

            <div className="rounded-none border border-border bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Retrieval Health</span>
                <Database className="size-4 text-brand-accent" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
                {overview.retrieval.activeChunks} chunks
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                {overview.retrieval.totalRuns} searches · {overview.retrieval.cacheHitRatePct}% cache hit · {overview.retrieval.missingEmbeddingsCount} missing vec
              </div>
            </div>

            <div className="rounded-none border border-border bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Tracked Cost (USD)</span>
                <DollarSign className="size-4 text-emerald-600" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
                ${(overview.costIntelligence.totalConfiguredCostUsd + overview.costIntelligence.totalEstimatedCostUsd).toFixed(4)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                {(overview.costIntelligence.totalInputTokens + overview.costIntelligence.totalOutputTokens).toLocaleString()} tokens tracked
              </div>
            </div>
          </div>

          {/* 2. Connector Health, Data Freshness & Data Quality / Governance */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-none border border-border bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Connector & Sync Health</h2>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {overview.connectors.connected}/{overview.connectors.total} active
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-none border border-border bg-muted/20 p-2.5">
                  <div className="font-mono text-[11px] text-muted-foreground">Connected</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums">{overview.connectors.connected}</div>
                </div>
                <div className="rounded-none border border-border bg-muted/20 p-2.5">
                  <div className="font-mono text-[11px] text-muted-foreground">Stale</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-amber-700">{overview.connectors.staleCount}</div>
                </div>
                <div className="rounded-none border border-border bg-muted/20 p-2.5">
                  <div className="font-mono text-[11px] text-muted-foreground">Failed</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-rose-700">{overview.connectors.failed}</div>
                </div>
              </div>
              {overview.connectors.recentJobs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No connector sync jobs recorded yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {overview.connectors.recentJobs.slice(0, 4).map((j) => (
                    <div key={j.jobId} className="flex items-center justify-between text-xs border-b border-border/60 pb-1 last:border-0">
                      <span className="font-mono truncate max-w-[140px]">{j.connectorId}</span>
                      <StatusBadge status={j.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-none border border-border bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Data Freshness & Drift</h2>
                {drift ? <StatusBadge status={drift.status} /> : <span className="font-mono text-[11px] text-muted-foreground">No scan</span>}
              </div>
              {drift ? (
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-none border border-border p-2.5">
                    <div className="text-muted-foreground">Freshness Score</div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums">{drift.freshnessScore}%</div>
                  </div>
                  <div className="rounded-none border border-border p-2.5">
                    <div className="text-muted-foreground">Data Quality</div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums">{drift.qualityScore}%</div>
                  </div>
                  <div className="rounded-none border border-border p-2.5">
                    <div className="text-muted-foreground">Knowledge Index</div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums">{drift.knowledgeScore}%</div>
                  </div>
                  <div className="rounded-none border border-border p-2.5">
                    <div className="text-muted-foreground">Governance Posture</div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums">{drift.governanceScore}%</div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Run a Freshness Scan to measure source staleness, temporal changes, extraction integrity, and index coverage.
                </p>
              )}
            </div>

            <div className="rounded-none border border-border bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Extraction & Governance</h2>
                <span className="font-mono text-[11px] text-muted-foreground">Real counts</span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Temporal Monitors / 24h Changes</span>
                  <span className="font-mono tabular-nums">
                    {overview.dataFreshnessAndQuality.temporalMonitorsCount} / {overview.dataFreshnessAndQuality.temporalRecentChangesCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Extractions (Failed / Total)</span>
                  <span className="font-mono tabular-nums">
                    {overview.dataFreshnessAndQuality.extractionFailedCount} / {overview.dataFreshnessAndQuality.extractionTotalCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Training-Blocked Space Docs</span>
                  <span className="font-mono tabular-nums">{overview.dataFreshnessAndQuality.trainingBlockedDocsCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Excluded Documents</span>
                  <span className="font-mono tabular-nums">{overview.dataFreshnessAndQuality.excludedDocsCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Verified Evidence Records</span>
                  <span className="font-mono tabular-nums">{overview.retrieval.totalEvidenceRecords}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Lexical Degradation Rate</span>
                  <span className="font-mono tabular-nums">{overview.retrieval.degradedLexicalRatePct}%</span>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Model Performance & Cost Breakdown Table */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">BYOM Model Performance & Cost Intelligence</h2>
                <p className="text-xs text-muted-foreground">
                  Costs distinguish customer-configured provider pricing from estimated usage.
                </p>
              </div>
              <div className="font-mono text-xs text-muted-foreground tabular-nums">
                Embeddings: ${overview.costIntelligence.embeddingCostUsd.toFixed(4)} · Eval: ${overview.costIntelligence.evaluationCostUsd.toFixed(4)}
              </div>
            </div>
            {overview.models.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-muted-foreground">
                No BYOM model traffic or evaluation metrics recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 font-mono text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Provider / Model</th>
                      <th className="px-4 py-2.5">Requests</th>
                      <th className="px-4 py-2.5">Success</th>
                      <th className="px-4 py-2.5">Avg / P95</th>
                      <th className="px-4 py-2.5">Tokens</th>
                      <th className="px-4 py-2.5">Cost</th>
                      <th className="px-4 py-2.5">Eval Pass / Faithfulness</th>
                      <th className="px-4 py-2.5">Health</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {overview.models.map((m, idx) => (
                      <tr key={`${m.provider}:${m.modelName}:${idx}`} className="hover:bg-muted/20">
                        <td className="px-4 py-3 font-medium">
                          <div>{m.modelName}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">{m.provider}</div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">{m.requestVolume}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">{m.successRatePct}%</td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {m.avgLatencyMs}ms / {m.p95LatencyMs}ms
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {(m.totalInputTokens + m.totalOutputTokens).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div>${(m.configuredCostUsd + m.estimatedCostUsd).toFixed(4)}</div>
                          <div className="text-[10px] text-muted-foreground">{m.costSource}</div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {m.latestPassRatePct !== null ? `${m.latestPassRatePct}% / ${m.avgFaithfulness ?? 0}%` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={m.degradationDetected ? 'critical' : 'healthy'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 4. Training Observatory */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Training Observatory</h2>
                <p className="text-xs text-muted-foreground">
                  Active and recent fine-tune jobs with tokens processed, elapsed time, spend source, and failure diagnosis.
                </p>
              </div>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {finetuneJobs.filter((j) => j.status === 'queued' || j.status === 'running').length} active
              </span>
            </div>
            {finetuneJobs.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-muted-foreground">
                No fine-tune jobs yet — generate a dataset in Training Studio to get started.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 font-mono text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Model / Adapter</th>
                      <th className="px-4 py-2.5">Provider</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Tokens</th>
                      <th className="px-4 py-2.5">Elapsed</th>
                      <th className="px-4 py-2.5">Cost</th>
                      <th className="px-4 py-2.5">Diagnosis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {finetuneJobs.slice(0, 10).map((job) => (
                      <tr key={job.jobId} className="hover:bg-muted/20">
                        <td className="px-4 py-3 font-medium">
                          <div>{job.baseModel}</div>
                          {job.adapterName && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {job.adapterName}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono uppercase text-[11px]">{job.provider}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={job.status} />
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {job.metrics?.trainedTokens ? job.metrics.trainedTokens.toLocaleString() : '—'}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {formatElapsedTime(job.createdAt, job.updatedAt, job.status)}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {typeof job.cost === 'number' ? (
                            <div>
                              <div>${job.cost.toFixed(4)}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {job.metrics?.costSource === 'litellm' || job.provider === 'litellm'
                                  ? 'LiteLLM spend'
                                  : 'modeled / provider'}
                              </div>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          {job.status === 'failed' ? (
                            <div className="text-[11px] text-rose-700 space-y-0.5">
                              <div className="font-medium">
                                {job.errorHint || 'Check provider logs, credentials, and dataset quality.'}
                              </div>
                              {job.error && (
                                <div className="truncate text-[10px] text-rose-600/80" title={job.error}>
                                  {job.error}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 5. Evaluation History */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-foreground">Continuous Evaluation History</h2>
            </div>
            {overview.recentEvaluations.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-muted-foreground">
                No model evaluation runs executed yet. Configure a rule or launch a run from Training Studio.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 font-mono text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Run Name</th>
                      <th className="px-4 py-2.5">Model</th>
                      <th className="px-4 py-2.5">Pass Rate</th>
                      <th className="px-4 py-2.5">Faithfulness</th>
                      <th className="px-4 py-2.5">Citations</th>
                      <th className="px-4 py-2.5">Latency</th>
                      <th className="px-4 py-2.5">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {overview.recentEvaluations.map((ev) => (
                      <tr key={ev.runId}>
                        <td className="px-4 py-2.5 font-medium">{ev.name}</td>
                        <td className="px-4 py-2.5 font-mono">{ev.provider}/{ev.modelName}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{ev.passRatePct}%</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{ev.avgFaithfulness}%</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{ev.avgCitationAccuracy}%</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{ev.avgLatencyMs}ms</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">${ev.totalCostUsd.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MONITORING RULES & DRIFT REPORTS */}
      {tab === 'monitoring' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Scheduled & Event-Driven Monitoring Rules</h2>
              <p className="text-xs text-muted-foreground">
                Evaluates thresholds and emits alerts without mutating production models or configs.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateRule(!showCreateRule)}
              className="inline-flex items-center gap-1.5 rounded-none bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
            >
              <Plus className="size-3.5" />
              New Monitoring Rule
            </button>
          </div>

          {showCreateRule && (
            <form onSubmit={handleCreateRule} className="rounded-none border border-border bg-white p-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Rule Name</label>
                  <input
                    required
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Daily Freshness & Quality Guard"
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Rule Type</label>
                  <select
                    value={ruleType}
                    onChange={(e) => setRuleType(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="drift">Drift & Quality</option>
                    <option value="freshness">Source Freshness</option>
                    <option value="continuous_eval">Continuous Evaluation</option>
                    <option value="latency">Model Latency</option>
                    <option value="cost">Model Cost Guard</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Cadence / Trigger</label>
                  <select
                    value={ruleCadence}
                    onChange={(e) => setRuleCadence(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="manual">Manual</option>
                    <option value="on_source_update">On Source Update</option>
                    <option value="on_model_change">On Model Change</option>
                    <option value="on_prompt_change">On Prompt Change</option>
                    <option value="on_retrieval_change">On Retrieval Change</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Min Freshness (%)</label>
                  <input
                    type="number"
                    value={ruleMinFreshness}
                    onChange={(e) => setRuleMinFreshness(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Min Faithfulness (%)</label>
                  <input
                    type="number"
                    value={ruleMinFaithfulness}
                    onChange={(e) => setRuleMinFaithfulness(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Max Latency (ms)</label>
                  <input
                    type="number"
                    value={ruleMaxLatency}
                    onChange={(e) => setRuleMaxLatency(e.target.value)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateRule(false)}
                  className="rounded-none border border-border px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-none bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer disabled:opacity-50"
                >
                  Save Rule
                </button>
              </div>
            </form>
          )}

          {/* Rules List */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="border-b border-border px-5 py-3 text-xs font-semibold text-foreground">
              Active Monitoring Rules
            </div>
            {rules.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-muted-foreground">
                No monitoring rules configured yet.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {rules.map((r) => (
                  <div key={r.ruleId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
                    <div>
                      <div className="font-semibold text-foreground">{r.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {r.ruleType} · cadence: {r.scheduleCadence} · last run: {r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : 'never'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleTriggerRule(r.ruleId)}
                        className="inline-flex items-center gap-1 rounded-none border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted/50 cursor-pointer"
                      >
                        <Play className="size-3" />
                        Run Now
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeleteRule(r.ruleId)}
                        className="inline-flex items-center rounded-none border border-border p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                        aria-label="Delete rule"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Monitoring Runs */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="border-b border-border px-5 py-3 text-xs font-semibold text-foreground">
              Recent Monitoring Runs
            </div>
            {runs.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-muted-foreground">
                No monitoring runs recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {runs.map((run) => (
                  <div key={run.runId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                    <div>
                      <div className="font-mono text-foreground">{run.runId}</div>
                      <div className="text-muted-foreground">
                        Trigger: {run.triggerReason} · {run.checksExecuted} check(s) · {run.breachesDetected} breach(es)
                      </div>
                    </div>
                    <StatusBadge status={run.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TRACE EXPLORER */}
      {tab === 'traces' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-none border border-border bg-white p-3.5">
            <select
              value={traceOpFilter}
              onChange={(e) => setTraceOpFilter(e.target.value)}
              className="rounded-none border border-border bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Operations</option>
              <option value="workspace_chat">workspace_chat</option>
              <option value="retrieval">retrieval</option>
              <option value="byom_inference">byom_inference</option>
              <option value="connector_sync">connector_sync</option>
              <option value="document_extraction">document_extraction</option>
              <option value="knowledge_indexing">knowledge_indexing</option>
              <option value="dataset_generation">dataset_generation</option>
              <option value="model_evaluation">model_evaluation</option>
              <option value="dataset_export">dataset_export</option>
            </select>
            <select
              value={traceStatusFilter}
              onChange={(e) => setTraceStatusFilter(e.target.value)}
              className="rounded-none border border-border bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="ok">ok</option>
              <option value="error">error</option>
            </select>
            <input
              value={traceCorrelationFilter}
              onChange={(e) => setTraceCorrelationFilter(e.target.value)}
              placeholder="Filter by correlationId..."
              className="flex-1 min-w-[180px] rounded-none border border-border bg-white px-3 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="rounded-none border border-border bg-white overflow-hidden">
            {traces.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-muted-foreground">
                No traces matched the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 font-mono text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Operation</th>
                      <th className="px-4 py-2.5">Correlation ID</th>
                      <th className="px-4 py-2.5">Provider / Strategy</th>
                      <th className="px-4 py-2.5">Duration</th>
                      <th className="px-4 py-2.5">Tokens / Cost</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {traces.map((tr) => (
                      <tr key={tr.traceId} className="hover:bg-muted/20">
                        <td className="px-4 py-2.5 font-mono font-medium">{tr.operationType}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">{tr.correlationId}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          {tr.provider ? `${tr.provider}/${tr.modelName ?? ''}` : tr.retrievalStrategy ?? 'internal'}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{Math.round(tr.durationMs)}ms</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">
                          {tr.inputTokens + tr.outputTokens} tok
                          {tr.estimatedCostUsd !== null ? ` · $${tr.estimatedCostUsd.toFixed(4)}` : ''}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={tr.status} />
                        </td>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => void handleInspectTrace(tr.traceId)}
                            className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted/60 cursor-pointer"
                          >
                            <Eye className="size-3" />
                            Spans
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ALERTS */}
      {tab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <select
              value={alertStatusFilter}
              onChange={(e) => setAlertStatusFilter(e.target.value)}
              className="rounded-none border border-border bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Alert Statuses</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
            </select>
          </div>

          <div className="rounded-none border border-border bg-white divide-y divide-border">
            {alerts.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-muted-foreground">
                No alerts recorded. Threshold breaches, connector errors, and degradation signals appear here.
              </div>
            ) : (
              alerts.map((a) => (
                <div key={a.alertId} className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={a.severity} />
                      <StatusBadge status={a.status} />
                      <span className="font-mono text-[11px] text-muted-foreground">{a.sourceComponent}</span>
                      <span className="text-xs font-semibold text-foreground">{a.title}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{a.description}</p>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {new Date(a.createdAt).toLocaleString()}
                      {a.actualValue !== null && ` · actual: ${a.actualValue}`}
                      {a.thresholdValue !== null && ` · threshold: ${a.thresholdValue}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleRunDiagnostics(a.alertId)}
                      className="rounded-none border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted/50 cursor-pointer"
                    >
                      Diagnose
                    </button>
                    {a.status === 'open' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleAlertAction(a.alertId, 'acknowledge')}
                        className="rounded-none border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted/50 cursor-pointer"
                      >
                        Acknowledge
                      </button>
                    )}
                    {a.status !== 'resolved' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleAlertAction(a.alertId, 'resolve')}
                        className="rounded-none bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer"
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: DIAGNOSTICS */}
      {tab === 'diagnostics' && (
        <div className="space-y-4">
          {diagnostics.length === 0 ? (
            <div className="rounded-none border border-border bg-white px-5 py-8 text-center text-xs text-muted-foreground">
              No diagnostic reports generated yet. Click "Run Diagnostics" to correlate recent errors, drift, and retrieval degradation.
            </div>
          ) : (
            diagnostics.map((d) => (
              <div key={d.diagnosticId} className="rounded-none border border-border bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-brand-accent" />
                    <span className="text-sm font-semibold text-foreground">{d.affectedComponent}</span>
                    <StatusBadge status={d.confidenceLevel} />
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {new Date(d.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-foreground">{d.likelyCause}</p>
                <div className="rounded-none border border-border bg-muted/20 p-3 text-xs">
                  <div className="font-semibold text-foreground">Recommended Action</div>
                  <div className="mt-0.5 text-muted-foreground">{d.recommendedAction}</div>
                </div>
                {d.supportingEvidence.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-mono text-[11px] uppercase text-muted-foreground">Supporting Telemetry Evidence</div>
                    {d.supportingEvidence.map((ev, idx) => (
                      <div key={idx} className="text-xs font-mono text-muted-foreground">
                        [{ev.source}:{ev.recordId}] {ev.summary}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 6: ENTERPRISE PRODUCTION READINESS (ADMIN-ONLY, SECRET-FREE) */}
      {tab === 'readiness' && (
        <div className="space-y-4">
          {readinessForbidden || !readiness ? (
            <div className="rounded-none border border-border bg-white px-5 py-8 text-center text-xs text-muted-foreground">
              Production readiness telemetry requires administrator or workspace owner permissions.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-border bg-white p-5">
                <div className="flex items-center gap-3">
                  <ShieldCheck className="size-5 text-brand-accent" />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {readiness.app.name} v{readiness.app.version} ({readiness.app.environment})
                      </span>
                      <StatusBadge
                        status={
                          readiness.overallStatus === 'ready'
                            ? 'healthy'
                            : readiness.overallStatus === 'not_ready'
                              ? 'critical'
                              : 'warning'
                        }
                      />
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {readiness.app.nodeVersion} · Uptime: {readiness.app.uptimeSeconds}s · Checked {new Date(readiness.generatedAt).toLocaleTimeString()}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleVerifyBackups(false)}
                    className="inline-flex items-center gap-1.5 rounded-none border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-muted/50 cursor-pointer disabled:opacity-50"
                  >
                    <HardDrive className="size-3.5" />
                    Verify Vault Integrity
                  </button>
                  {readiness.database.driver === 'sqlite' && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleVerifyBackups(true)}
                      className="inline-flex items-center gap-1.5 rounded-none bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer disabled:opacity-50"
                    >
                      <Database className="size-3.5" />
                      Create Verified Snapshot
                    </button>
                  )}
                </div>
              </div>

              {readiness.warnings.length > 0 && (
                <div className="rounded-none border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Operational Warnings</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {readiness.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-none border border-border bg-white p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">Database & Migrations</span>
                    <StatusBadge status={readiness.database.healthy ? 'healthy' : 'critical'} />
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                    <div>Driver: {readiness.database.driver}</div>
                    <div>Latency: {readiness.database.latencyMs}ms</div>
                    <div>
                      Schema: v{readiness.database.latestMigrationVersion} / v{readiness.database.expectedMigrationVersion} ({readiness.database.migrationStatus})
                    </div>
                  </div>
                </div>

                <div className="rounded-none border border-border bg-white p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">Raw Vault Storage</span>
                    <StatusBadge
                      status={
                        readiness.storage.lastIntegrityCheck === null
                          ? 'warning'
                          : readiness.storage.lastIntegrityCheck.healthy
                            ? 'healthy'
                            : 'critical'
                      }
                    />
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                    <div>Driver: {readiness.storage.driver}</div>
                    <div>
                      Last Scan:{' '}
                      {readiness.storage.lastIntegrityCheck
                        ? `${readiness.storage.lastIntegrityCheck.totalFilesScanned} blob(s), ${readiness.storage.lastIntegrityCheck.corruptedCount} corrupted`
                        : 'not yet scanned'}
                    </div>
                    <div>Missing Keys: {readiness.storage.lastIntegrityCheck?.missingCount ?? 0}</div>
                  </div>
                </div>

                <div className="rounded-none border border-border bg-white p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">Schedulers & Queues</span>
                    <StatusBadge status="ok" />
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                    <div>Connector Poller: {readiness.schedulers.connectorSchedulerRunning ? 'running' : 'stopped'}</div>
                    <div>Monitoring Poller: {readiness.schedulers.monitoringSchedulerRunning ? 'running' : 'stopped'}</div>
                    <div>Sync Queue: {readiness.queues.connectorSyncPending} pending · {readiness.queues.connectorSyncFailed} failed</div>
                    <div>Index Queue: {readiness.queues.indexingPending} pending · {readiness.queues.indexingFailed} failed</div>
                  </div>
                </div>

                <div className="rounded-none border border-border bg-white p-5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">BYOM & Crypto Posture</span>
                    <StatusBadge status={readiness.providers.encryptionKeyConfigured ? 'healthy' : 'warning'} />
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                    <div>Models: {readiness.providers.activeModels}/{readiness.providers.totalConfiguredModels} active</div>
                    <div>Embeddings: {readiness.providers.embeddingProvider}</div>
                    <div>Vault Encryption Key: {readiness.providers.encryptionKeyConfigured ? 'configured' : 'unset'}</div>
                  </div>
                </div>

                <div className="rounded-none border border-border bg-white p-5 space-y-2 text-xs md:col-span-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">Backups & Verified Restore Tests</span>
                    <StatusBadge
                      status={
                        readiness.backups.lastRestoreTestPassed === true
                          ? 'healthy'
                          : readiness.backups.lastBackupId
                            ? 'warning'
                            : 'open'
                      }
                    />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 font-mono text-[11px] text-muted-foreground">
                    <div>Last Backup: {readiness.backups.lastBackupAt ? new Date(readiness.backups.lastBackupAt).toLocaleString() : 'none'}</div>
                    <div>Retained Snapshots: {readiness.backups.retainedBackupCount}</div>
                    <div>Last Restore Test: {readiness.backups.lastRestoreTestAt ? new Date(readiness.backups.lastRestoreTestAt).toLocaleString() : 'none'}</div>
                    <div>Restore Verified: {readiness.backups.lastRestoreTestPassed === null ? 'not run' : readiness.backups.lastRestoreTestPassed ? 'passed' : 'failed'}</div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 7: RETENTION & NOTIFICATION SETTINGS */}
      {tab === 'settings' && settings && (
        <form onSubmit={handleSaveSettings} className="rounded-none border border-border bg-white p-5 space-y-5 max-w-2xl">
          <h2 className="text-sm font-semibold text-foreground">Observability Retention & Alert Channels</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Trace Retention (Days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={retDays}
                onChange={(e) => setRetDays(e.target.value)}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Metric Retention (Days)</label>
              <input
                type="number"
                min={1}
                max={730}
                value={metricDays}
                onChange={(e) => setMetricDays(e.target.value)}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-3 border-t border-border pt-4">
            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={webhookEnabled}
                onChange={(e) => setWebhookEnabled(e.target.checked)}
              />
              Enable Outbound Webhook Notifications (HTTPS only, private addresses blocked)
            </label>
            {webhookEnabled && (
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Webhook URL</label>
                <input
                  type="url"
                  placeholder="https://alerts.example.com/originzero"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Minimum Notification Severity</label>
              <select
                value={minSeverity}
                onChange={(e) => setMinSeverity(e.target.value as 'info' | 'warning' | 'critical')}
                className="rounded-none border border-border bg-white px-3 py-2 text-xs"
              >
                <option value="info">info</option>
                <option value="warning">warning</option>
                <option value="critical">critical</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handlePruneTraces()}
              className="rounded-none border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted/50 cursor-pointer"
            >
              Prune Expired Traces Now
            </button>
            <button
              type="submit"
              disabled={busyAction}
              className="rounded-none bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer disabled:opacity-50"
            >
              Save Settings
            </button>
          </div>
        </form>
      )}

      {/* Trace Detail Modal */}
      {selectedTrace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-none border border-border bg-white p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Trace Detail: {selectedTrace.trace.traceId}</h3>
                <p className="font-mono text-[11px] text-muted-foreground">
                  correlationId: {selectedTrace.trace.correlationId} · {selectedTrace.trace.operationType}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedTrace(null)} className="rounded p-1 hover:bg-muted cursor-pointer">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs font-mono">
              <div>Status: {selectedTrace.trace.status}</div>
              <div>Duration: {Math.round(selectedTrace.trace.durationMs)}ms</div>
              <div>Evidence Refs: {selectedTrace.trace.evidenceRefs.length}</div>
              <div>Tokens: {selectedTrace.trace.inputTokens + selectedTrace.trace.outputTokens}</div>
            </div>
            {selectedTrace.trace.errorMessage && (
              <div className="rounded-none border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 font-mono">
                [{selectedTrace.trace.errorCategory}] {selectedTrace.trace.errorMessage}
              </div>
            )}
            <div className="space-y-2">
              <div className="font-mono text-[11px] uppercase text-muted-foreground">
                Spans ({selectedTrace.spans.length})
              </div>
              {selectedTrace.spans.length === 0 ? (
                <p className="text-xs text-muted-foreground">Top-level trace recorded without child spans.</p>
              ) : (
                selectedTrace.spans.map((sp) => (
                  <div key={sp.spanId} className="rounded-none border border-border p-2.5 text-xs">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold">{sp.spanName}</span>
                      <span>{Math.round(sp.durationMs)}ms</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
