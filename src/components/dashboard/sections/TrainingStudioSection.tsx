/**
 * OriginZero Model Intelligence — Training Studio & Dataset Intelligence Dashboard Section.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode,
  GitCompare,
  GraduationCap,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { apiDownload, apiRequest } from '@/src/lib/apiClient';
import { SPDX_LICENSE_OPTIONS } from '@/src/lib/spdxLicenses';
import { DEFAULT_STUDIO_CAPABILITIES, fetchStudioCapabilities, type StudioCapabilities } from '@/src/lib/studioCapabilities';
import { cn } from '@/src/lib/utils';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { EmptyState, PageHero, StatCard } from '@/src/components/shared/page';
import { DistillationSection } from './DistillationSection';

type ExportFormat = 'jsonl' | 'instruction' | 'chat' | 'qa' | 'evaluation' | 'manifest';
type DatasetSplit = 'train' | 'val' | 'all';
type FinetuneProviderId = 'openai' | 'openai_compatible' | 'litellm' | 'llamafactory' | 'local_lora';
type SyntheticMode = 'instruction_augmentation' | 'hard_negative_mining' | 'claim_backed_qa';

const EXPORT_FORMAT_OPTIONS: Array<{ id: ExportFormat; label: string }> = [
  { id: 'jsonl', label: 'JSONL' },
  { id: 'instruction', label: 'Instruction' },
  { id: 'chat', label: 'Chat' },
  { id: 'qa', label: 'Q&A' },
  { id: 'evaluation', label: 'Evaluation' },
  { id: 'manifest', label: 'Manifest' },
];

const FINETUNE_PROVIDERS: Array<{
  id: FinetuneProviderId;
  label: string;
  enableHint: string;
  defaultBaseModel: string;
}> = [
  {
    id: 'openai',
    label: 'OpenAI',
    enableHint: 'Enable ORIGINZERO_FINETUNING_ENABLED to use OpenAI fine-tuning',
    defaultBaseModel: 'gpt-4o-mini-2024-07-18',
  },
  {
    id: 'openai_compatible',
    label: 'OpenAI Compatible',
    enableHint: 'Enable ORIGINZERO_FINETUNING_ENABLED to use OpenAI-compatible fine-tuning',
    defaultBaseModel: 'custom-base-model',
  },
  {
    id: 'litellm',
    label: 'LiteLLM',
    enableHint: 'Enable LITELLM_ENABLED to route fine-tuning through LiteLLM',
    defaultBaseModel: 'gpt-4o-mini',
  },
  {
    id: 'llamafactory',
    label: 'LLaMA-Factory',
    enableHint: 'Enable LLAMAFACTORY_ENABLED to use local training',
    defaultBaseModel: 'meta-llama/Llama-3.1-8B-Instruct',
  },
  {
    id: 'local_lora',
    label: 'Local (LoRA)',
    enableHint: 'Enable ORIGINZERO_LOCAL_FINETUNING_ENABLED and PYTHON_SERVICE_ENABLED to use the local LoRA sidecar',
    defaultBaseModel: 'Qwen/Qwen2.5-0.5B-Instruct',
  },
];

interface LocalLoraCapabilities {
  enabled: boolean;
  flagEnabled: boolean;
  pythonServiceEnabled: boolean;
  reachable: boolean;
  cudaAvailable: boolean;
  gpuName: string | null;
  vramGb: number;
  dependenciesInstalled: boolean;
  maxFeasibleModelSize: string;
  activeJobId: string | null;
  queueDepth: number;
  note: string;
}

interface DatasetFreshnessSummary {
  score: number;
  staleCount: number;
  totalCount: number;
  oldestRecordAge: number | null;
  oldestStaleSince?: string | null;
  lastComputedAt: string;
}

type DatasetLicenseSummary = Record<string, number> & {
  unknown: number;
};

interface DatasetVerificationCriterion {
  met: boolean;
  detail: string;
}

interface DatasetVerificationStatus {
  verified: boolean;
  verifiedAt: string | null;
  qualityThreshold: number;
  criteria: {
    freshness: DatasetVerificationCriterion;
    provenance: DatasetVerificationCriterion;
    licensing: DatasetVerificationCriterion;
    governance: DatasetVerificationCriterion;
    quality: DatasetVerificationCriterion;
  };
}

interface DatasetRecord {
  datasetId: string;
  name: string;
  description: string;
  datasetType: string;
  status: string;
  latestVersionNumber?: number;
  recordCount?: number;
  approvedCount?: number;
  freshnessScore?: number | null;
  freshness?: DatasetFreshnessSummary;
  licenseSummary?: DatasetLicenseSummary;
  verification?: DatasetVerificationStatus;
  verifiedAt?: string | null;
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
  generationSource?: 'space' | 'synthetic';
  sourceLicense?: string | null;
  licenseSource?: 'declared' | 'inferred' | 'manual' | 'unknown';
  retrievedAt?: string | null;
  contentHash?: string | null;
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
  runType?: 'single' | 'compare';
  regressionDetected?: boolean;
  comparisonReport?: {
    overallStatus: 'improved' | 'unchanged' | 'regressed';
    metrics: Array<{ label: string; delta: number; regressed: boolean }>;
  } | null;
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

interface FinetunePreflightResult {
  canSubmit: boolean;
  datasetId: string;
  versionId: string;
  provider: FinetuneProviderId;
  baseModel: string;
  totalRecordCount: number;
  approvedRecordCount: number;
  trainCount: number;
  valCount: number;
  valSplitRatio: number;
  qualityDistribution: {
    high: number;
    medium: number;
    low: number;
    avgScore: number;
  };
  estimatedCostUsd: number;
  costSource: 'litellm' | 'modeled';
  costNote: string;
  warnings: string[];
  blockingIssues: string[];
}

interface FinetuneJob {
  jobId: string;
  datasetId: string;
  versionId: string;
  provider: string;
  baseModel: string;
  adapterName?: string | null;
  valSplitRatio?: number | null;
  comparisonEvalRunId?: string | null;
  errorHint?: string | null;
  providerJobId: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  fineTunedModel: string | null;
  registeredModelId: string | null;
  metrics: {
    trainedTokens?: number | null;
    approvedRecords?: number | null;
    trainRecords?: number | null;
    valRecords?: number | null;
    progressPct?: number | null;
    currentStep?: number | null;
    totalSteps?: number | null;
    epoch?: number | null;
    trainingLoss?: number | null;
    artifactUri?: string | null;
    warning?: string | null;
    costSource?: string | null;
  };
  cost: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

function getProviderEnabled(provider: FinetuneProviderId, caps: StudioCapabilities): boolean {
  if (provider === 'litellm') return caps.litellm;
  if (provider === 'llamafactory') return caps.llamafactory;
  if (provider === 'local_lora') return caps.localFinetuning;
  return caps.finetuning;
}

function getJobProgressPct(job: FinetuneJob): number {
  if (typeof job.metrics?.progressPct === 'number') {
    return Math.max(0, Math.min(100, job.metrics.progressPct));
  }
  if (job.status === 'succeeded') return 100;
  if (job.status === 'running') return 55;
  if (job.status === 'queued') return 15;
  return 0;
}

export function TrainingStudioSection() {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [spaces, setSpaces] = useState<KnowledgeSpace[]>([]);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvaluationRun[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [capabilities, setCapabilities] = useState<StudioCapabilities>(DEFAULT_STUDIO_CAPABILITIES);
  const [studioTab, setStudioTab] = useState<'datasets' | 'distillation'>('datasets');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [datasetName, setDatasetName] = useState('');
  const [datasetDesc, setDatasetDesc] = useState('');
  const [datasetType, setDatasetType] = useState('qa');

  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [activeDatasetDetail, setActiveDatasetDetail] = useState<DatasetRecord | null>(null);
  const [versions, setVersions] = useState<DatasetVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [records, setRecords] = useState<DatasetItemRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Phase 12 freshness, license, and verification state
  const [freshnessDetail, setFreshnessDetail] = useState<DatasetFreshnessSummary | null>(null);
  const [licenseSummary, setLicenseSummary] = useState<DatasetLicenseSummary | null>(null);
  const [verificationDetail, setVerificationDetail] = useState<DatasetVerificationStatus | null>(null);
  const [licenseFilter, setLicenseFilter] = useState<string>('all');
  const [bulkLicenseChoice, setBulkLicenseChoice] = useState<string>('MIT');
  const [bulkLicensing, setBulkLicensing] = useState(false);
  const [reRetrieving, setReRetrieving] = useState(false);

  const [selectedSpaceIds, setSelectedSpaceIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);

  // Export split state
  const [exportSplit, setExportSplit] = useState<DatasetSplit>('all');
  const [splitRatioPct, setSplitRatioPct] = useState<number>(90);

  // Synthetic data modal state
  const [syntheticModalOpen, setSyntheticModalOpen] = useState(false);
  const [syntheticMode, setSyntheticMode] = useState<SyntheticMode>('instruction_augmentation');
  const [syntheticCount, setSyntheticCount] = useState('10');
  const [synthesizing, setSynthesizing] = useState(false);

  // GIE claim-backed modal state
  const [claimsModalOpen, setClaimsModalOpen] = useState(false);
  const [claimsStatus, setClaimsStatus] = useState<'' | 'VERIFIED' | 'CORROBORATED' | 'SUPPORTED'>('');
  const [claimsPredicateKey, setClaimsPredicateKey] = useState('');
  const [claimsDomainLabel, setClaimsDomainLabel] = useState('');
  const [claimsMaxRecords, setClaimsMaxRecords] = useState('50');
  const [importingClaims, setImportingClaims] = useState(false);

  // Eval modal state
  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [evalModelId, setEvalModelId] = useState('');
  const [evalRunName, setEvalRunName] = useState('Model Benchmark Run');
  const [evaluating, setEvaluating] = useState(false);

  // Fine-tune modal state
  const [finetuneEnabled, setFinetuneEnabled] = useState(false);
  const [finetuneJobs, setFinetuneJobs] = useState<FinetuneJob[]>([]);
  const [compatibleFinetuneModels, setCompatibleFinetuneModels] = useState<CompatibleFinetuneModel[]>([]);
  const [finetuneModalOpen, setFinetuneModalOpen] = useState(false);
  const [finetuneProvider, setFinetuneProvider] = useState<FinetuneProviderId>('openai');
  const [finetuneModelId, setFinetuneModelId] = useState('');
  const [finetuneBaseModel, setFinetuneBaseModel] = useState('');
  const [finetuneSuffix, setFinetuneSuffix] = useState('');
  const [finetuneAdapterName, setFinetuneAdapterName] = useState('');
  const [finetuneDatasetFormat, setFinetuneDatasetFormat] = useState<'alpaca' | 'sharegpt'>('alpaca');
  const [finetuneEpochs, setFinetuneEpochs] = useState('');
  const [finetuning, setFinetuning] = useState(false);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<FinetunePreflightResult | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [localLoraCaps, setLocalLoraCaps] = useState<LocalLoraCapabilities | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dsRes, spaceRes, modRes, runRes, recRes, ftRes, studioCaps, localCapRes] = await Promise.all([
        apiRequest<{ datasets: DatasetRecord[] }>('/api/model-intelligence/datasets'),
        apiRequest<{ spaces: KnowledgeSpace[] }>('/api/model-intelligence/spaces').catch((e) => {
          console.warn('Training Studio failed to load spaces:', e);
          return { spaces: [] };
        }),
        apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch((e) => {
          console.warn('Training Studio failed to load models:', e);
          return { models: [] };
        }),
        apiRequest<{ runs: EvaluationRun[] }>('/api/model-intelligence/evaluation/runs').catch((e) => {
          console.warn('Training Studio failed to load evaluation runs:', e);
          return { runs: [] };
        }),
        apiRequest<{ recommendations: Recommendation[] }>('/api/model-intelligence/evaluation/recommendations').catch((e) => {
          console.warn('Training Studio failed to load recommendations:', e);
          return { recommendations: [] };
        }),
        apiRequest<{
          enabled: boolean;
          capabilities?: Partial<StudioCapabilities> & {local_lora?: boolean};
          jobs: FinetuneJob[];
          compatibleModels: CompatibleFinetuneModel[];
        }>('/api/model-intelligence/finetuning/jobs').catch((e) => {
          console.warn('Training Studio failed to load fine-tuning jobs:', e);
          return {
            enabled: false,
            capabilities: undefined,
            jobs: [],
            compatibleModels: [],
          };
        }),
        fetchStudioCapabilities(),
        apiRequest<{localLora?: LocalLoraCapabilities}>('/api/model-intelligence/finetuning/capabilities').catch(
          () => ({localLora: undefined})
        ),
      ]);

      const mergedCaps: StudioCapabilities = {
        ...studioCaps,
        finetuning: studioCaps.finetuning || Boolean(ftRes.capabilities?.finetuning ?? ftRes.enabled),
        litellm: studioCaps.litellm || Boolean(ftRes.capabilities?.litellm),
        llamafactory: studioCaps.llamafactory || Boolean(ftRes.capabilities?.llamafactory),
        localFinetuning: studioCaps.localFinetuning || Boolean(ftRes.capabilities?.local_lora),
      };

      setCapabilities(mergedCaps);
      if (localCapRes?.localLora) setLocalLoraCaps(localCapRes.localLora);
      setDatasets(dsRes.datasets ?? []);
      setSpaces(spaceRes.spaces ?? []);
      setModels(modRes.models ?? []);
      setEvalRuns(runRes.runs ?? []);
      setRecommendations(recRes.recommendations ?? []);
      setFinetuneEnabled(
        mergedCaps.finetuning || mergedCaps.litellm || mergedCaps.llamafactory || mergedCaps.localFinetuning
      );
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
    if (activeJobs.length === 0) return;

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
          setNotice('Fine-tuning completed! The new model is now registered in Your AI models.');
          const [modRes, runRes] = await Promise.all([
            apiRequest<{ models: ModelConfig[] }>('/api/model-intelligence/models').catch(() => null),
            apiRequest<{ runs: EvaluationRun[] }>('/api/model-intelligence/evaluation/runs').catch(() => null),
          ]);
          if (!cancelled && modRes?.models) setModels(modRes.models);
          if (!cancelled && runRes?.runs) setEvalRuns(runRes.runs);
        }
      })();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [finetuneJobs]);

  const loadDatasetDetail = useCallback(async (datasetId: string, overrideLicenseFilter?: string) => {
    try {
      const res = await apiRequest<{
        dataset: DatasetRecord;
        versions: DatasetVersion[];
        freshness?: DatasetFreshnessSummary;
        licenseSummary?: DatasetLicenseSummary;
        verification?: DatasetVerificationStatus;
      }>(`/api/model-intelligence/datasets/${datasetId}`);
      setActiveDatasetDetail(res.dataset ?? null);
      setFreshnessDetail(res.freshness ?? res.dataset?.freshness ?? null);
      setLicenseSummary(res.licenseSummary ?? res.dataset?.licenseSummary ?? null);
      setVerificationDetail(res.verification ?? res.dataset?.verification ?? null);
      setVersions(res.versions ?? []);
      const latestVer = res.versions?.[0]?.versionId;
      setActiveVersionId(latestVer ?? null);
      if (latestVer) {
        const effFilter = overrideLicenseFilter ?? licenseFilter;
        const licenseQuery = effFilter && effFilter !== 'all' ? `&license=${encodeURIComponent(effFilter)}` : '';
        const recRes = await apiRequest<{ records: DatasetItemRecord[] }>(
          `/api/model-intelligence/datasets/${datasetId}/records?versionId=${latestVer}${licenseQuery}`
        );
        setRecords(recRes.records ?? []);
      } else {
        setRecords([]);
      }
    } catch {
      setActiveDatasetDetail(null);
      setFreshnessDetail(null);
      setLicenseSummary(null);
      setVerificationDetail(null);
      setVersions([]);
      setRecords([]);
    }
  }, [licenseFilter]);

  useEffect(() => {
    if (activeDatasetId) {
      void loadDatasetDetail(activeDatasetId);
    }
  }, [activeDatasetId, loadDatasetDetail]);

  // Load pre-flight check whenever modal opens or provider/ratio/epochs change
  useEffect(() => {
    if (!finetuneModalOpen || !activeDatasetId || !activeVersionId) return;
    let cancelled = false;
    setPreflightLoading(true);
    const epochsNum = finetuneEpochs.trim() ? Number(finetuneEpochs.trim()) : NaN;
    const hyperparameters =
      Number.isInteger(epochsNum) && epochsNum >= 1 && epochsNum <= 50
        ? { nEpochs: epochsNum }
        : undefined;

    apiRequest<{ preflight: FinetunePreflightResult }>('/api/model-intelligence/finetuning/preflight', {
      method: 'POST',
      body: JSON.stringify({
        datasetId: activeDatasetId,
        versionId: activeVersionId,
        provider: finetuneProvider,
        modelId: finetuneModelId || undefined,
        baseModel: finetuneBaseModel.trim() || undefined,
        valSplitRatio: splitRatioPct / 100,
        hyperparameters,
      }),
    })
      .then((res) => {
        if (!cancelled) setPreflight(res.preflight);
      })
      .catch(() => {
        if (!cancelled) setPreflight(null);
      })
      .finally(() => {
        if (!cancelled) setPreflightLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    finetuneModalOpen,
    activeDatasetId,
    activeVersionId,
    finetuneProvider,
    finetuneModelId,
    finetuneBaseModel,
    finetuneEpochs,
    splitRatioPct,
  ]);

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

  const handleGenerateSynthetic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDatasetId) return;
    setSynthesizing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ count: number; syntheticEngine: string }>(
        `/api/model-intelligence/datasets/${activeDatasetId}/synthesize`,
        {
          method: 'POST',
          body: JSON.stringify({
            mode: syntheticMode,
            count: Math.max(1, Math.min(200, Number(syntheticCount) || 10)),
            spaceIds: selectedSpaceIds.length > 0 ? selectedSpaceIds : undefined,
          }),
        }
      );
      setSyntheticModalOpen(false);
      setNotice(
        `Generated ${res.count} synthetic record(s) via ${res.syntheticEngine}. All synthetic records require human review before training export.`
      );
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synthetic generation failed.');
    } finally {
      setSynthesizing(false);
    }
  };

  const handleImportFromGieClaims = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDatasetId) return;
    setImportingClaims(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        count: number;
        summary: { eligible: number; blocked: number };
        syntheticEngine: string;
      }>(`/api/model-intelligence/datasets/${encodeURIComponent(activeDatasetId)}/from-claims`, {
        method: 'POST',
        body: {
          maxRecords: Math.max(1, Math.min(200, Number(claimsMaxRecords) || 50)),
          ...(claimsStatus ? { status: claimsStatus } : {}),
          ...(claimsPredicateKey.trim() ? { predicateKey: claimsPredicateKey.trim() } : {}),
          ...(claimsDomainLabel.trim() ? { domainLabel: claimsDomainLabel.trim() } : {}),
        },
      });
      setClaimsModalOpen(false);
      setNotice(
        `Imported ${res.count} claim-backed record(s) via ${res.syntheticEngine} (${res.summary.eligible} eligible, ${res.summary.blocked} blocked). All records require human review before training export.`
      );
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import records from GIE claims.');
    } finally {
      setImportingClaims(false);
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
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update record status.');
    }
  };

  const handleUpdateRecordLicense = async (recordId: string, sourceLicense: string) => {
    if (!activeDatasetId) return;
    setError(null);
    try {
      await apiRequest(`/api/model-intelligence/datasets/${activeDatasetId}/records/${recordId}`, {
        method: 'PATCH',
        body: JSON.stringify({ sourceLicense: sourceLicense || null }),
      });
      setNotice(sourceLicense ? `Record license updated to ${sourceLicense}.` : 'Record license cleared.');
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update record license.');
    }
  };

  const handleBulkSetLicense = async () => {
    if (!activeDatasetId) return;
    setBulkLicensing(true);
    setError(null);
    try {
      const res = await apiRequest<{ updatedCount: number; licenseSummary: DatasetLicenseSummary }>(
        `/api/model-intelligence/datasets/${activeDatasetId}/records/set-license`,
        {
          method: 'POST',
          body: JSON.stringify({ sourceLicense: bulkLicenseChoice || null }),
        }
      );
      setLicenseSummary(res.licenseSummary);
      setNotice(`Applied ${bulkLicenseChoice} license to ${res.updatedCount} record(s).`);
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply bulk license.');
    } finally {
      setBulkLicensing(false);
    }
  };

  const handleReRetrieveStale = async () => {
    if (!activeDatasetId) return;
    setReRetrieving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ refreshedCount: number; refreshedUrls: string[] }>(
        `/api/model-intelligence/datasets/${activeDatasetId}/re-retrieve`,
        { method: 'POST' }
      );
      setNotice(
        `Re-retrieved ${res.refreshedCount} stale record(s) into a new version as pending_review.`
      );
      await loadDatasetDetail(activeDatasetId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-retrieve stale records.');
    } finally {
      setReRetrieving(false);
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (!activeDatasetId) return;
    setError(null);
    const ratio = (splitRatioPct / 100).toFixed(2);
    const url = `/api/model-intelligence/datasets/${encodeURIComponent(activeDatasetId)}/export?format=${encodeURIComponent(format)}&split=${encodeURIComponent(exportSplit)}&splitRatio=${encodeURIComponent(ratio)}${
      activeVersionId ? `&versionId=${encodeURIComponent(activeVersionId)}` : ''
    }`;
    try {
      const { blob, filename } = await apiDownload(url);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename || `dataset-${activeDatasetId}-${format}.${format === 'manifest' ? 'json' : 'jsonl'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export dataset.');
    }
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
  const anyFinetuneProviderEnabled =
    capabilities.finetuning || capabilities.litellm || capabilities.llamafactory;
  const canLaunchFinetune =
    anyFinetuneProviderEnabled && Boolean(activeDatasetId) && Boolean(activeVersionId);
  const finetuneDisabledReason = !anyFinetuneProviderEnabled
    ? 'Fine-tuning is disabled (enable ORIGINZERO_FINETUNING_ENABLED, LITELLM_ENABLED, or LLAMAFACTORY_ENABLED).'
    : !activeDatasetId || !activeVersionId
      ? 'Select a dataset with at least one version before launching fine-tuning.'
      : undefined;

  const handleOpenFinetuneModal = () => {
    const firstEnabled = FINETUNE_PROVIDERS.find((p) => getProviderEnabled(p.id, capabilities));
    const initialProvider = firstEnabled?.id ?? 'openai';
    setFinetuneProvider(initialProvider);
    const matchingModel = compatibleFinetuneModels.find((m) => m.provider === initialProvider);
    if (matchingModel) {
      setFinetuneModelId(matchingModel.modelId);
      setFinetuneBaseModel(matchingModel.modelName);
    } else {
      setFinetuneModelId('');
      setFinetuneBaseModel(firstEnabled?.defaultBaseModel ?? 'gpt-4o-mini');
    }
    setFinetuneModalOpen(true);
  };

  const handleSelectFinetuneProvider = (next: FinetuneProviderId) => {
    if (!getProviderEnabled(next, capabilities)) return;
    setFinetuneProvider(next);
    const match = compatibleFinetuneModels.find((m) => m.provider === next);
    const meta = FINETUNE_PROVIDERS.find((p) => p.id === next);
    if (match) {
      setFinetuneModelId(match.modelId);
      setFinetuneBaseModel(match.modelName);
    } else {
      setFinetuneModelId('');
      setFinetuneBaseModel(meta?.defaultBaseModel ?? '');
    }
  };

  const handleStartFinetune = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDatasetId || !activeVersionId) return;
    if (preflight && !preflight.canSubmit) return;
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
          provider: finetuneProvider,
          modelId: finetuneModelId || undefined,
          baseModel: finetuneBaseModel.trim() || undefined,
          suffix: finetuneSuffix.trim() || undefined,
          adapterName:
            finetuneProvider === 'llamafactory' ? finetuneAdapterName.trim() || undefined : undefined,
          datasetFormat:
            finetuneProvider === 'llamafactory' ? finetuneDatasetFormat : undefined,
          valSplitRatio: splitRatioPct / 100,
          hyperparameters,
        }),
      });
      setFinetuneModalOpen(false);
      setFinetuneSuffix('');
      setFinetuneAdapterName('');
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

  const matchingModelsForProvider = compatibleFinetuneModels.filter(
    (m) => m.provider === finetuneProvider
  );

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Datasets & fine-tuning"
        title="Datasets & fine-tuning"
        subline="Create Q&A datasets from your spaces, review quality, export JSONL, or fine-tune models."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 text-xs font-semibold text-oz-ink hover:bg-oz-stone cursor-pointer"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-none bg-oz-ink px-3.5 text-xs font-semibold text-oz-lime hover:bg-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              New Dataset
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Datasets"
          value={String(datasets.length)}
          tickerValue={datasets.length}
          detail={`${datasets.filter((d) => d.verifiedAt || d.verification?.verified).length} verified`}
          icon={GraduationCap}
        />
        <StatCard
          label="Knowledge Spaces"
          value={String(spaces.length)}
          tickerValue={spaces.length}
          detail="Available sources"
          icon={FileCode}
        />
        <StatCard
          label="Connected Models"
          value={String(models.length)}
          tickerValue={models.length}
          detail="Ready for eval"
          icon={Sparkles}
        />
        <StatCard
          variant="stone"
          label="Eval Runs"
          value={String(evalRuns.length)}
          tickerValue={evalRuns.length}
          detail={`${finetuneJobs.length} fine-tune jobs`}
          icon={GitCompare}
        />
      </div>

      {/* Studio Mode Tabs */}
      <div role="tablist" aria-label="Training Studio sections" className="flex flex-wrap items-center gap-1.5 border-b border-oz-ink pb-2">
        <button
          type="button"
          role="tab"
          aria-selected={studioTab === 'datasets'}
          onClick={() => setStudioTab('datasets')}
          className={cn(
            'rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide transition-colors cursor-pointer',
            studioTab === 'datasets'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          Datasets & Training
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={studioTab === 'distillation'}
          onClick={() => setStudioTab('distillation')}
          className={cn(
            'rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide transition-colors cursor-pointer',
            studioTab === 'distillation'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          Distillation
        </button>
      </div>

      {studioTab === 'distillation' ? (
        <DistillationSection
          capabilities={capabilities}
          datasets={datasets}
          spaces={spaces}
          models={models}
          onOpenDataset={(datasetId) => {
            setActiveDatasetId(datasetId);
            setStudioTab('datasets');
          }}
        />
      ) : (
        <>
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

      {/* Recommendations Banner */}
      {recommendations.length > 0 && (
        <div className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-stone p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-xs text-oz-ink">
            <Sparkles className="h-4 w-4 text-oz-indigo" />
            <span>Improvement Recommendations ({recommendations.length})</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {recommendations.slice(0, 2).map((rec) => (
              <div key={rec.recommendationId} className="rounded-none border border-oz-line bg-oz-white p-3 text-xs space-y-1">
                <div className="font-semibold text-oz-ink">{rec.title}</div>
                <div className="text-oz-muted">{rec.actionableGuidance}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Dataset Form */}
      {showCreate && (
        <form onSubmit={handleCreateDataset} className="space-y-4 rounded-none border border-border bg-oz-mist p-5">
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
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-foreground">Dataset Type</span>
              <select
                value={datasetType}
                onChange={(e) => setDatasetType(e.target.value)}
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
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
                className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90"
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
            <div className="rounded-none border border-dashed border-border bg-oz-mist p-6 text-center text-xs text-muted-foreground">
              No datasets yet. Connect a data source or generate a dataset from a Knowledge Space to start training.
            </div>
          ) : (
            <div className="space-y-2">
              {datasets.map((d) => {
                const freshnessScore = d.freshness?.score ?? d.freshnessScore;
                const showFreshnessChip =
                  capabilities.datasetFreshness && typeof freshnessScore === 'number';
                const isVerified =
                  capabilities.verifiedDatasets && Boolean(d.verifiedAt || d.verification?.verified);
                const freshnessChipClass =
                  typeof freshnessScore === 'number'
                    ? freshnessScore >= 80
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : freshnessScore >= 50
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    : '';
                return (
                  <button
                    key={d.datasetId}
                    type="button"
                    onClick={() => {
                      setLicenseFilter('all');
                      setActiveDatasetId(d.datasetId);
                    }}
                    className={cn(
                      'w-full text-left rounded-none border p-4 transition-all cursor-pointer',
                      activeDatasetId === d.datasetId
                        ? 'border-oz-ink border-l-4 border-l-oz-indigo bg-oz-stone'
                        : 'border-oz-line bg-oz-white hover:border-oz-ink hover:bg-oz-mist'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-oz-ink">{d.name}</span>
                      <div className="flex items-center gap-1.5">
                        {isVerified && (
                          <span
                            data-testid="verified-dataset-badge"
                            className="inline-flex items-center gap-1 rounded-none border border-emerald-400 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-900"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Verified
                          </span>
                        )}
                        <span className="rounded-none border border-oz-line bg-oz-mist px-1.5 py-0.5 font-mono text-[10px] uppercase text-oz-muted">
                          {d.datasetType}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-oz-muted line-clamp-1">
                      {d.description || 'No description'}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px] text-oz-muted">
                      <span>Records: {d.recordCount ?? 0}</span>
                      {showFreshnessChip && (
                        <span
                          data-testid="freshness-score-chip"
                          className={cn('rounded-none border px-1.5 py-0.5 font-semibold', freshnessChipClass)}
                        >
                          Freshness: {freshnessScore}%
                        </span>
                      )}
                      <span className="rounded-none border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-800 font-semibold">
                        Approved: {d.approvedCount ?? 0}
                      </span>
                      <span>v{d.latestVersionNumber ?? 1}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Dataset Workspace / Inspector */}
        <div className="rounded-none border border-oz-ink bg-oz-white p-5 space-y-4 lg:col-span-2">
          {!activeDatasetId ? (
            <EmptyState
              icon={GraduationCap}
              title="Select a dataset"
              description="Select a dataset to generate records, inspect lineage, export splits, and run model evaluations."
              className="border-0 min-h-[240px]"
            />
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-oz-ink pb-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Dataset Workspace</h2>
                  <p className="text-xs text-muted-foreground">
                    Manage versions, review quality scores, approve synthetic drafts, and export train/val splits.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSyntheticModalOpen(true)}
                    disabled={!capabilities.syntheticData}
                    title={
                      !capabilities.syntheticData
                        ? 'Enable SYNTHETIC_DATA_ENABLED=true to generate synthetic records'
                        : 'Generate synthetic training candidates for human review'
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-none border px-3 py-1.5 text-xs font-medium',
                      capabilities.syntheticData
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                        : 'border-border bg-slate-100 text-muted-foreground/70 cursor-not-allowed'
                    )}
                  >
                    {capabilities.syntheticData ? (
                      <Wand2 className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5" />
                    )}
                    Generate synthetic records
                  </button>
                  <button
                    type="button"
                    onClick={() => setClaimsModalOpen(true)}
                    disabled={!capabilities.gie}
                    title={
                      !capabilities.gie
                        ? 'Enable ORIGINZERO_GIE_ENABLED=true to import verified GIE claims'
                        : 'Generate deterministic claim-backed Q&A records from verified GIE claims for human review'
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-none border px-3 py-1.5 text-xs font-medium',
                      capabilities.gie
                        ? 'border-oz-ink bg-white text-foreground hover:bg-slate-50'
                        : 'border-border bg-slate-100 text-muted-foreground/70 cursor-not-allowed'
                    )}
                  >
                    {capabilities.gie ? (
                      <Sparkles className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5" />
                    )}
                    From GIE claims
                  </button>
                  <button
                    type="button"
                    onClick={() => setEvalModalOpen(true)}
                    disabled={models.length === 0 || records.length === 0}
                    className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" /> Evaluate Models
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenFinetuneModal}
                    disabled={!canLaunchFinetune}
                    title={finetuneDisabledReason}
                    className="inline-flex items-center gap-1 rounded-none bg-foreground px-3 py-1.5 text-xs font-medium text-white hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <GraduationCap className="h-3.5 w-3.5" /> Fine-tune
                  </button>
                </div>
              </div>

              {/* Phase 12: Verified Dataset Badge & Criteria Checklist */}
              {capabilities.verifiedDatasets && (
                <div
                  data-testid="dataset-verification-panel"
                  className="rounded-none border border-border bg-oz-mist p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-semibold text-foreground">Verified Training Data Status</h3>
                      {verificationDetail?.verified ? (
                        <span className="inline-flex items-center gap-1 rounded-none border border-emerald-400 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-emerald-900">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-none border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-amber-900">
                          Not verified yet
                        </span>
                      )}
                    </div>
                    {verificationDetail?.verifiedAt && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        Earned: {new Date(verificationDetail.verifiedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                  {!verificationDetail ? (
                    <div className="text-xs text-muted-foreground">
                      Verification status will evaluate once dataset records are available.
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(
                        [
                          { key: 'freshness', label: 'Freshness >= 80' },
                          { key: 'provenance', label: '100% Provenance' },
                          { key: 'licensing', label: '100% Known SPDX License' },
                          { key: 'governance', label: '100% Approved Governance' },
                          { key: 'quality', label: `Avg Quality >= ${verificationDetail.qualityThreshold}` },
                        ] as const
                      ).map((item) => {
                        const c = verificationDetail.criteria[item.key];
                        return (
                          <div
                            key={item.key}
                            className={cn(
                              'flex items-start gap-2 rounded-none border px-2.5 py-2 text-xs',
                              c.met
                                ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900'
                                : 'border-rose-200 bg-rose-50/50 text-rose-900'
                            )}
                          >
                            {c.met ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            ) : (
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold">{item.label}</div>
                              <div className="text-[11px] opacity-85">{c.detail}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Phase 12: Dataset Freshness Panel */}
              {capabilities.datasetFreshness && (
                <div
                  data-testid="dataset-freshness-panel"
                  className="rounded-none border border-border bg-oz-mist p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-semibold text-foreground">Dataset Freshness</h3>
                      {freshnessDetail && (
                        <span
                          className={cn(
                            'rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                            freshnessDetail.score >= 80
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : freshnessDetail.score >= 50
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : 'border-rose-300 bg-rose-50 text-rose-900'
                          )}
                        >
                          {freshnessDetail.score}/100
                        </span>
                      )}
                      <TierBadge label="EDGE" />
                    </div>
                    <button
                      type="button"
                      disabled={reRetrieving || !freshnessDetail || freshnessDetail.staleCount === 0}
                      onClick={() => void handleReRetrieveStale()}
                      className="inline-flex items-center gap-1.5 rounded-none border border-border bg-white px-3 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', reRetrieving && 'animate-spin')} />
                      {reRetrieving ? 'Re-retrieving...' : 'Re-retrieve stale records'}
                    </button>
                  </div>
                  {!freshnessDetail || freshnessDetail.totalCount === 0 ? (
                    <div className="text-xs text-muted-foreground">
                      No records evaluated yet. Generate a dataset version to track source freshness.
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <div>
                        {freshnessDetail.staleCount > 0 ? (
                          <span className="font-medium text-rose-700">
                            {freshnessDetail.staleCount} record{freshnessDetail.staleCount === 1 ? '' : 's'} stale
                            {freshnessDetail.oldestStaleSince
                              ? ` since ${new Date(freshnessDetail.oldestStaleSince).toLocaleDateString()}`
                              : ''}
                          </span>
                        ) : (
                          <span className="font-medium text-emerald-700">
                            All {freshnessDetail.totalCount} records fresh against source deltas and watch cadence.
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px]">
                        Checked: {new Date(freshnessDetail.lastComputedAt).toLocaleTimeString()}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Phase 12: License Tracking Panel */}
              {capabilities.licenseTracking && (
                <div
                  data-testid="dataset-license-panel"
                  className="rounded-none border border-border bg-oz-mist p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xs font-semibold text-foreground">License Attribution (SPDX)</h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-muted-foreground">Filter:</span>
                        <select
                          aria-label="Filter records by license"
                          value={licenseFilter}
                          onChange={(e) => {
                            const next = e.target.value;
                            setLicenseFilter(next);
                            if (activeDatasetId) {
                              void loadDatasetDetail(activeDatasetId, next);
                            }
                          }}
                          className="rounded-none border border-border bg-white px-2 py-1 text-xs"
                        >
                          <option value="all">All licenses</option>
                          <option value="unknown">Unknown only</option>
                          {Object.keys(licenseSummary ?? {})
                            .filter((k) => k !== 'unknown')
                            .map((spdx) => (
                              <option key={spdx} value={spdx}>
                                {spdx} ({licenseSummary?.[spdx]})
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Bulk SPDX license"
                          value={bulkLicenseChoice}
                          onChange={(e) => setBulkLicenseChoice(e.target.value)}
                          className="rounded-none border border-border bg-white px-2 py-1 text-xs"
                        >
                          {SPDX_LICENSE_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.id} — {opt.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={bulkLicensing || records.length === 0}
                          onClick={() => void handleBulkSetLicense()}
                          className="rounded-none bg-foreground px-2.5 py-1 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
                        >
                          {bulkLicensing ? 'Applying...' : 'Apply to all'}
                        </button>
                      </div>
                    </div>
                  </div>
                  {licenseSummary && Object.keys(licenseSummary).length > 0 ? (
                    <div className="flex flex-wrap gap-2 font-mono text-[10px]">
                      {Object.entries(licenseSummary).map(([k, count]) => (
                        <span
                          key={k}
                          className={cn(
                            'rounded-none border px-2 py-0.5',
                            k === 'unknown' && count > 0
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-border bg-white text-foreground'
                          )}
                        >
                          {k}: {count}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      No license breakdown available until records are generated.
                    </div>
                  )}
                </div>
              )}

              {/* Export Controls: 6 formats + split selector + ratio slider */}
              <div className="rounded-none border border-border bg-oz-mist p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-foreground">
                    Export Dataset ({approvedRecordCount} approved{activeDatasetDetail?.name ? ` · ${activeDatasetDetail.name}` : ''})
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="inline-flex items-center gap-1.5">
                      <span className="text-muted-foreground">Split:</span>
                      <select
                        value={exportSplit}
                        onChange={(e) => setExportSplit(e.target.value as DatasetSplit)}
                        aria-label="Export split"
                        className="rounded-none border border-border bg-white px-2 py-1 text-xs"
                      >
                        <option value="all">all</option>
                        <option value="train">train</option>
                        <option value="val">val</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-muted-foreground">Ratio:</span>
                      <input
                        type="range"
                        min={50}
                        max={95}
                        step={5}
                        value={splitRatioPct}
                        onChange={(e) => setSplitRatioPct(Number(e.target.value))}
                        aria-label="Train validation split ratio"
                        className="w-20 accent-indigo-600"
                      />
                      <span className="font-mono text-[11px] tabular-nums text-foreground">
                        {splitRatioPct}/{100 - splitRatioPct}
                      </span>
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {EXPORT_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleExport(opt.id)}
                      className="inline-flex items-center gap-1 rounded-none border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50"
                    >
                      {opt.id === 'jsonl' ? (
                        <Download className="h-3.5 w-3.5" />
                      ) : (
                        <FileCode className="h-3.5 w-3.5" />
                      )}
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Generator Panel */}
              <div className="rounded-none border border-border bg-oz-mist p-4 space-y-3">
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
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-none border px-2.5 py-1.5 text-xs',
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
                      className="rounded-none bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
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
                  <div className="rounded-none border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    No records match the current filter in this version.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {records.map((r) => (
                      <div key={r.recordId} className="rounded-none border border-border bg-oz-mist p-3 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate font-mono text-[10px] text-muted-foreground">{r.externalId}</span>
                            {r.generationSource === 'synthetic' && (
                              <span className="rounded-none border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-indigo-700">
                                synthetic
                              </span>
                            )}
                            {capabilities.licenseTracking && (
                              <span className="rounded-none border border-border bg-white px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                {r.sourceLicense || 'unknown'} ({r.licenseSource ?? 'unknown'})
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {capabilities.licenseTracking && (
                              <select
                                aria-label={`License for ${r.externalId}`}
                                value={r.sourceLicense ?? ''}
                                onChange={(e) => void handleUpdateRecordLicense(r.recordId, e.target.value)}
                                className="rounded-none border border-border bg-white px-2 py-0.5 text-[11px]"
                              >
                                <option value="">Unknown license</option>
                                {SPDX_LICENSE_OPTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.id}
                                  </option>
                                ))}
                              </select>
                            )}
                            <span className="rounded-none border border-oz-violet bg-oz-stone px-1.5 py-0.5 font-mono text-[10px] text-oz-indigo">
                              Quality: {r.qualityScores.overallScore}/100
                            </span>
                            <select
                              value={r.validationStatus}
                              onChange={(e) => void handleUpdateRecordStatus(r.recordId, e.target.value as any)}
                              className="rounded-none border border-border bg-white px-2 py-0.5 text-[11px]"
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
          <div className="rounded-none border border-dashed border-border bg-oz-mist p-6 text-center text-xs text-muted-foreground">
            No model evaluation benchmarks run yet.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {evalRuns.map((run) => (
              <div key={run.runId} className="rounded-none border border-border bg-white p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-foreground">{run.name}</span>
                  <span
                    className={cn(
                      'shrink-0 rounded-none px-1.5 py-0.5 font-mono text-[10px] uppercase',
                      run.regressionDetected
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-50 text-emerald-700'
                    )}
                  >
                    {run.regressionDetected ? 'regressed' : run.status}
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
              Disabled — enable ORIGINZERO_FINETUNING_ENABLED, LITELLM_ENABLED, or LLAMAFACTORY_ENABLED
            </span>
          )}
        </div>
        {finetuneJobs.length === 0 ? (
          <div className="rounded-none border border-dashed border-border bg-oz-mist p-6 text-center text-xs text-muted-foreground">
            No fine-tune jobs yet — generate a dataset to get started
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {finetuneJobs.map((job) => {
              const isActive = job.status === 'queued' || job.status === 'running';
              const progressPct = getJobProgressPct(job);
              const linkedEval = job.comparisonEvalRunId
                ? evalRuns.find((r) => r.runId === job.comparisonEvalRunId)
                : null;
              const statusClass =
                job.status === 'succeeded'
                  ? 'bg-emerald-50 text-emerald-700'
                  : job.status === 'failed'
                    ? 'bg-red-50 text-red-700'
                    : job.status === 'cancelled'
                      ? 'bg-slate-100 text-slate-600'
                      : 'bg-indigo-50 text-indigo-700';
              return (
                <div key={job.jobId} className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-white p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-oz-ink">{job.baseModel}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-none border px-1.5 py-0.5 font-mono text-[10px] uppercase',
                            job.provider === 'local_lora'
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                              : 'border-oz-line bg-oz-stone text-oz-ink'
                          )}
                        >
                          {job.provider === 'local_lora' ? 'Local LoRA' : job.provider}
                        </span>
                        {job.adapterName && (
                          <span className="truncate font-mono text-[10px] text-oz-muted">
                            adapter: {job.adapterName}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className={cn('shrink-0 rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase', statusClass)}>
                      {job.status}
                    </span>
                  </div>

                  {/* Progress indicator */}
                  {(isActive || job.status === 'succeeded') && (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-none bg-oz-stone">
                        <div
                          className={cn(
                            'h-full rounded-none transition-all',
                            job.status === 'succeeded' ? 'bg-emerald-600' : 'bg-oz-indigo'
                          )}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap justify-between gap-1 font-mono text-[10px] text-oz-muted">
                        <span>
                          {isActive ? 'Polling status...' : 'Completed'}
                          {typeof job.metrics?.currentStep === 'number' && typeof job.metrics?.totalSteps === 'number' && job.metrics.totalSteps > 0
                            ? ` · step ${job.metrics.currentStep}/${job.metrics.totalSteps}`
                            : ''}
                          {typeof job.metrics?.trainingLoss === 'number'
                            ? ` · loss ${job.metrics.trainingLoss.toFixed(4)}`
                            : ''}
                        </span>
                        <span>{progressPct}%</span>
                      </div>
                    </div>
                  )}

                  {job.providerJobId && (
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      Provider ID: {job.providerJobId}
                    </div>
                  )}
                  {job.fineTunedModel && (
                    <div className="rounded-none border border-emerald-200 bg-emerald-50/60 px-2.5 py-1.5 text-[11px] text-emerald-800">
                      <div className="font-medium break-all">{job.fineTunedModel}</div>
                      {job.registeredModelId && (
                        <div className="mt-0.5 text-[10px] text-emerald-700">
                          Registered in Your AI models
                        </div>
                      )}
                    </div>
                  )}
                  {job.comparisonEvalRunId && (
                    <div
                      className={cn(
                        'flex items-center gap-1.5 rounded-none border px-2.5 py-1.5 text-[10px] font-medium',
                        linkedEval?.regressionDetected
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : 'border-blue-200 bg-blue-50 text-blue-800'
                      )}
                    >
                      <GitCompare className="h-3 w-3 shrink-0" />
                      <span>
                        {linkedEval?.comparisonReport
                          ? `Comparison eval: ${linkedEval.comparisonReport.overallStatus}`
                          : `Eval run: ${job.comparisonEvalRunId}`}
                      </span>
                    </div>
                  )}
                  {job.error && (
                    <div className="rounded-none border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 space-y-1">
                      <div>{job.error}</div>
                      {job.errorHint && (
                        <div className="text-[10px] text-red-800/90 font-medium">Hint: {job.errorHint}</div>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 font-mono text-[10px] text-muted-foreground">
                    <div>Records: <span className="text-foreground">{job.metrics?.trainRecords ?? job.metrics?.approvedRecords ?? '—'}</span></div>
                    <div>
                      Cost:{' '}
                      <span className="text-foreground">
                        {job.cost !== null ? `$${job.cost.toFixed(4)}` : '—'}
                      </span>
                    </div>
                  </div>
                  {isActive && (
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSyncFinetuneJob(job.jobId)}
                        className="inline-flex items-center gap-1 rounded-none border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                      >
                        <RefreshCw className="h-3 w-3" /> Refresh
                      </button>
                      <button
                        type="button"
                        disabled={cancellingJobId === job.jobId}
                        onClick={() => void handleCancelFinetuneJob(job.jobId)}
                        className="inline-flex items-center gap-1 rounded-none border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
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

      {/* Synthetic Data Modal */}
      {syntheticModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <form onSubmit={handleGenerateSynthetic} className="w-full max-w-md rounded-none border border-oz-ink bg-oz-white p-6 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Generate Synthetic Records</h2>
            <p className="text-xs text-muted-foreground">
              Generated candidates enter the review queue as <span className="font-mono font-semibold">pending_review</span> with a{' '}
              <span className="font-mono font-semibold">synthetic</span> badge and are never auto-approved.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Synthesis Mode</span>
              <select
                value={syntheticMode}
                onChange={(e) => setSyntheticMode(e.target.value as SyntheticMode)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              >
                <option value="instruction_augmentation">Instruction Augmentation</option>
                <option value="hard_negative_mining">Hard Negative Mining</option>
                <option value="claim_backed_qa">Claim-Backed Q&amp;A</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Record Count (1–200)</span>
              <input
                type="number"
                min={1}
                max={200}
                value={syntheticCount}
                onChange={(e) => setSyntheticCount(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSyntheticModalOpen(false)}
                className="rounded-none border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={synthesizing}
                className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {synthesizing ? 'Synthesizing...' : 'Generate Drafts'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GIE Claim-Backed Modal */}
      {claimsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <form onSubmit={handleImportFromGieClaims} className="w-full max-w-md rounded-none border border-oz-ink bg-oz-white p-6 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Import From Verified GIE Claims</h2>
            <p className="text-xs text-muted-foreground">
              Builds deterministic Q&amp;A training records directly from eligible GIE claims (no LLM or Python sidecar required). All imported records enter the review queue as{' '}
              <span className="font-mono font-semibold">pending_review</span>.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Verification Status Filter</span>
              <select
                value={claimsStatus}
                onChange={(e) => setClaimsStatus(e.target.value as '' | 'VERIFIED' | 'CORROBORATED' | 'SUPPORTED')}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              >
                <option value="">All eligible (VERIFIED / CORROBORATED / SUPPORTED)</option>
                <option value="VERIFIED">VERIFIED only</option>
                <option value="CORROBORATED">CORROBORATED only</option>
                <option value="SUPPORTED">SUPPORTED only</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Predicate Key (optional)</span>
              <input
                type="text"
                maxLength={120}
                placeholder="e.g. FOUNDED_IN"
                value={claimsPredicateKey}
                onChange={(e) => setClaimsPredicateKey(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs font-mono"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Domain Label (optional)</span>
              <input
                type="text"
                maxLength={120}
                placeholder="e.g. corporate intelligence"
                value={claimsDomainLabel}
                onChange={(e) => setClaimsDomainLabel(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Max Records (1–200)</span>
              <input
                type="number"
                min={1}
                max={200}
                value={claimsMaxRecords}
                onChange={(e) => setClaimsMaxRecords(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setClaimsModalOpen(false)}
                className="rounded-none border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importingClaims}
                className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {importingClaims ? 'Importing...' : 'Import Claims'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Fine-tune Modal */}
      {finetuneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <form onSubmit={handleStartFinetune} className="w-full max-w-lg rounded-none border border-oz-ink bg-oz-white p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-base font-semibold text-foreground">Launch Fine-tuning Job</h2>
            <p className="text-xs text-muted-foreground">
              Choose a training provider, review pre-flight dataset checks, and submit using your configured provider credentials.
            </p>

            {/* Provider Picker */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-foreground">Training Provider</span>
              <div className="grid grid-cols-2 gap-2">
                {FINETUNE_PROVIDERS.map((p) => {
                  const enabled = getProviderEnabled(p.id, capabilities);
                  const selected = finetuneProvider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!enabled}
                      title={!enabled ? p.enableHint : p.label}
                      onClick={() => handleSelectFinetuneProvider(p.id)}
                      className={cn(
                        'flex items-center justify-between rounded-none border px-3 py-2 text-xs font-medium transition-colors',
                        !enabled
                          ? 'border-border bg-slate-100 text-muted-foreground/60 cursor-not-allowed'
                          : selected
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                            : 'border-border bg-white text-foreground hover:bg-slate-50'
                      )}
                    >
                      <span>{p.label}</span>
                      {!enabled && <Lock className="h-3 w-3 shrink-0" />}
                    </button>
                  );
                })}
              </div>
              {finetuneProvider === 'local_lora' && (
                <div className="rounded-none border border-oz-line bg-oz-stone/50 p-3 text-[11px] space-y-1">
                  <div className="flex items-center justify-between font-medium text-oz-ink">
                    <span>Local LoRA Sidecar Hardware</span>
                    <span className="font-mono text-[10px] uppercase">
                      {localLoraCaps?.reachable
                        ? localLoraCaps.cudaAvailable
                          ? `CUDA · ${localLoraCaps.vramGb} GB VRAM`
                          : 'CPU only (tiny models <1B)'
                        : localLoraCaps?.enabled
                          ? 'Unreachable'
                          : 'Disabled'}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {localLoraCaps?.note ||
                      'Set ORIGINZERO_LOCAL_FINETUNING_ENABLED=true and PYTHON_SERVICE_ENABLED=true to enable self-hosted LoRA training.'}
                  </div>
                  {localLoraCaps?.reachable && (
                    <div className="font-mono text-[10px] text-oz-muted">
                      Max feasible model: {localLoraCaps.maxFeasibleModelSize}
                      {localLoraCaps.gpuName ? ` · GPU: ${localLoraCaps.gpuName}` : ''}
                      {localLoraCaps.queueDepth > 0 ? ` · Queue: ${localLoraCaps.queueDepth}` : ''}
                    </div>
                  )}
                </div>
              )}
              {!capabilities.localFinetuning && finetuneProvider !== 'local_lora' && (
                <p className="text-[11px] text-muted-foreground">
                  Local (LoRA) requires ORIGINZERO_LOCAL_FINETUNING_ENABLED=true and PYTHON_SERVICE_ENABLED=true.
                </p>
              )}
            </div>

            {matchingModelsForProvider.length > 0 && (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">Provider Connection</span>
                <select
                  value={finetuneModelId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setFinetuneModelId(nextId);
                    const match = matchingModelsForProvider.find((m) => m.modelId === nextId);
                    if (match) setFinetuneBaseModel(match.modelName);
                  }}
                  className="w-full rounded-none border border-border px-3 py-2 text-xs"
                >
                  {matchingModelsForProvider.map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {m.displayName} ({m.provider})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Base Model</span>
              <input
                type="text"
                required
                value={finetuneBaseModel}
                onChange={(e) => setFinetuneBaseModel(e.target.value)}
                placeholder="gpt-4o-mini-2024-07-18"
                className="w-full rounded-none border border-border px-3 py-2 text-xs font-mono"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              {finetuneProvider === 'llamafactory' ? (
                <>
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium text-foreground">Adapter Name</span>
                    <input
                      type="text"
                      maxLength={40}
                      value={finetuneAdapterName}
                      onChange={(e) => setFinetuneAdapterName(e.target.value)}
                      placeholder="oz-lora-v1"
                      className="w-full rounded-none border border-border px-3 py-2 text-xs font-mono"
                    />
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium text-foreground">Dataset Format</span>
                    <select
                      value={finetuneDatasetFormat}
                      onChange={(e) => setFinetuneDatasetFormat(e.target.value as 'alpaca' | 'sharegpt')}
                      className="w-full rounded-none border border-border px-3 py-2 text-xs"
                    >
                      <option value="alpaca">Alpaca JSON</option>
                      <option value="sharegpt">ShareGPT JSON</option>
                    </select>
                  </label>
                </>
              ) : (
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-foreground">Suffix (optional)</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={finetuneSuffix}
                    onChange={(e) => setFinetuneSuffix(e.target.value)}
                    placeholder="oz-support-v1"
                    className="w-full rounded-none border border-border px-3 py-2 text-xs"
                  />
                </label>
              )}
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">Epochs (optional)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={finetuneEpochs}
                  onChange={(e) => setFinetuneEpochs(e.target.value)}
                  placeholder="auto"
                  className="w-full rounded-none border border-border px-3 py-2 text-xs"
                />
              </label>
            </div>

            {/* Pre-flight Check Panel */}
            <div className="rounded-none border border-border bg-oz-mist p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">Pre-flight Check</span>
                {preflightLoading && (
                  <span className="font-mono text-[10px] text-muted-foreground">Checking...</span>
                )}
              </div>
              {preflight ? (
                <>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div>
                      Approved:{' '}
                      <span className="font-semibold text-foreground">{preflight.approvedRecordCount}</span>
                      <span className="text-muted-foreground"> / {preflight.totalRecordCount}</span>
                    </div>
                    <div>
                      Split ({Math.round(preflight.valSplitRatio * 100)}/{Math.round((1 - preflight.valSplitRatio) * 100)}):{' '}
                      <span className="font-semibold text-foreground">{preflight.trainCount}</span> train ·{' '}
                      <span className="font-semibold text-foreground">{preflight.valCount}</span> val
                    </div>
                    <div className="col-span-2">
                      Quality avg: <span className="font-semibold text-foreground">{preflight.qualityDistribution.avgScore}</span>{' '}
                      (high {preflight.qualityDistribution.high} · med {preflight.qualityDistribution.medium} · low {preflight.qualityDistribution.low})
                    </div>
                    <div className="col-span-2">
                      Est. cost:{' '}
                      <span className="font-semibold text-foreground">
                        ${preflight.estimatedCostUsd.toFixed(4)}
                      </span>{' '}
                      <span className="rounded-none bg-slate-200/70 px-1 py-0.5 text-[10px] uppercase text-slate-700">
                        {preflight.costSource === 'litellm' ? 'LiteLLM' : 'modeled'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-muted-foreground">{preflight.costNote}</p>
                  {preflight.blockingIssues.length > 0 && (
                    <div className="rounded-none border border-red-200 bg-red-50 p-2 text-[11px] text-red-800 space-y-1">
                      {preflight.blockingIssues.map((issue, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{issue}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {preflight.warnings.length > 0 && (
                    <div className="rounded-none border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800 space-y-0.5">
                      {preflight.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                !preflightLoading && (
                  <p className="text-[11px] text-muted-foreground">Pre-flight summary unavailable for this selection.</p>
                )
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFinetuneModalOpen(false)}
                className="rounded-none border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  finetuning ||
                  !finetuneBaseModel.trim() ||
                  Boolean(preflight && !preflight.canSubmit)
                }
                className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {finetuning ? 'Submitting Job...' : 'Start Fine-tuning'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Evaluation Modal */}
      {evalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink/60 p-4">
          <form onSubmit={handleRunEvaluation} className="w-full max-w-md rounded-none border border-oz-ink bg-oz-white p-6 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Evaluate connected model</h2>
            <p className="text-xs text-muted-foreground">Run benchmark questions from the active dataset version against one of your connected models.</p>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Benchmark Run Name</span>
              <input
                type="text"
                value={evalRunName}
                onChange={(e) => setEvalRunName(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-foreground">Target Model</span>
              <select
                value={evalModelId}
                onChange={(e) => setEvalModelId(e.target.value)}
                className="w-full rounded-none border border-border px-3 py-2 text-xs"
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
                className="rounded-none border border-border px-3 py-2 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={evaluating || !evalModelId}
                className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50"
              >
                {evaluating ? 'Evaluating Model...' : 'Start Evaluation Run'}
              </button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </div>
  );
}
