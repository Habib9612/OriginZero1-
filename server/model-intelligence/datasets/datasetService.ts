/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Service.
 */
import crypto from 'node:crypto';
import type {IntelligenceEngine} from '../../intelligence/routerEngine.ts';
import {normalizeAndValidateUrlSyntax, SsrfBlockedError} from '../../security/ssrf.ts';
import type {AlertingService} from '../observability/alertingService.ts';
import type {MonitoringScheduler} from '../observability/monitoringScheduler.ts';
import type {SpacesService} from '../spaces/spacesService.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import {sha256Hex} from '../../temporal/normalizer.ts';
import {DatasetStore} from './datasetStore.ts';
import {DatasetGenerator} from './datasetGenerator.ts';
import {DatasetQualityEngine} from './datasetQualityEngine.ts';
import {DatasetExporter, normalizeSplitRatio, type ExportFormat} from './datasetExporter.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import {
  generateClaimBackedExamples,
  summarizeClaimBackedEligibility,
} from './claimBackedGenerator.ts';
import type {ClaimEvidenceRecord, ClaimRecord} from '../../global-intelligence/verification/types.ts';
import {
  computeDatasetFreshness,
  evaluateDatasetFreshness,
  isDatasetFreshnessEnabled,
} from './freshness.ts';
import {
  isLicenseTrackingEnabled,
  summarizeDatasetLicenses,
  validateSpdxLicense,
} from './license.ts';
import {
  computeVerifiedStatus,
  isVerifiedDatasetsEnabled,
} from './verification.ts';
import {
  DatasetError,
  type DatasetFreshnessSummary,
  type DatasetLicenseSummary,
  type DatasetRecord,
  type DatasetRecordRecord,
  type DatasetSplit,
  type DatasetStalenessSummary,
  type DatasetType,
  type DatasetVerificationStatus,
  type DatasetVersionRecord,
  type GenerationSource,
  type SyntheticMode,
  type ValidationStatus,
} from './types.ts';

export function isSyntheticDataEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SYNTHETIC_DATA_ENABLED === 'true';
}

const VALID_SYNTHETIC_MODES: readonly SyntheticMode[] = [
  'instruction_augmentation',
  'hard_negative_mining',
  'claim_backed_qa',
];

function isValidSyntheticMode(mode: string): mode is SyntheticMode {
  return (VALID_SYNTHETIC_MODES as readonly string[]).includes(mode);
}

export class DatasetService {
  readonly store: DatasetStore;
  readonly generator: DatasetGenerator;
  readonly qualityEngine: DatasetQualityEngine;
  readonly exporter: DatasetExporter;

  constructor(options: {
    store?: DatasetStore;
    spacesService: SpacesService;
    retrievalStore: RetrievalStore;
  }) {
    this.store = options.store ?? new DatasetStore();
    this.generator = new DatasetGenerator({
      spacesService: options.spacesService,
      retrievalStore: options.retrievalStore,
    });
    this.qualityEngine = new DatasetQualityEngine();
    this.exporter = new DatasetExporter();
  }

  async createDataset(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    description?: string;
    datasetType?: DatasetType;
    userId?: string | null;
  }): Promise<DatasetRecord> {
    if (!input.name?.trim()) {
      throw new DatasetError('Dataset name is required.', 400, 'INVALID_NAME');
    }
    return this.store.createDataset({
      tenantId: input.tenantId,
      projectId: input.projectId,
      name: input.name,
      description: input.description,
      datasetType: input.datasetType,
      createdByUserId: input.userId,
    });
  }

  private sanitizeDatasetForFlags(dataset: DatasetRecord): DatasetRecord {
    const out: DatasetRecord = {...dataset};
    if (!isDatasetFreshnessEnabled()) {
      delete out.freshnessScore;
      delete out.freshnessComputedAt;
      delete out.freshness;
    }
    if (!isVerifiedDatasetsEnabled()) {
      delete out.verifiedAt;
      delete out.verification;
    }
    if (!isLicenseTrackingEnabled()) {
      delete out.licenseSummary;
    }
    return out;
  }

  async listDatasets(tenantId: string, projectId?: string | null): Promise<DatasetRecord[]> {
    const items = await this.store.listDatasets(tenantId, projectId);
    const freshnessOn = isDatasetFreshnessEnabled();
    const verifiedOn = isVerifiedDatasetsEnabled();
    if (!freshnessOn && !verifiedOn) {
      return items.map((d) => this.sanitizeDatasetForFlags(d));
    }

    const enriched: DatasetRecord[] = [];
    for (const d of items) {
      const copy: DatasetRecord = {...d};
      if (freshnessOn) {
        const freshness = await computeDatasetFreshness(this.store, tenantId, d.datasetId);
        copy.freshness = freshness;
        copy.freshnessScore = freshness.score;
        copy.freshnessComputedAt = freshness.lastComputedAt;
      }
      if (verifiedOn) {
        const verification = await computeVerifiedStatus(this.store, tenantId, d.datasetId, {
          forceFreshness: false,
        });
        copy.verification = verification;
        copy.verifiedAt = verification.verifiedAt;
      }
      enriched.push(this.sanitizeDatasetForFlags(copy));
    }
    return enriched;
  }

  async getDataset(tenantId: string, datasetId: string): Promise<DatasetRecord | null> {
    const dataset = await this.store.getDatasetById(tenantId, datasetId);
    if (!dataset) return null;

    const copy: DatasetRecord = {...dataset};
    if (isDatasetFreshnessEnabled()) {
      const freshness = await computeDatasetFreshness(this.store, tenantId, datasetId);
      copy.freshness = freshness;
      copy.freshnessScore = freshness.score;
      copy.freshnessComputedAt = freshness.lastComputedAt;
    }
    if (isLicenseTrackingEnabled()) {
      const versions = await this.store.listVersions(tenantId, datasetId);
      const latestVer = versions[0];
      const records = latestVer
        ? await this.store.listRecords(tenantId, datasetId, latestVer.versionId, {limit: 5000})
        : [];
      copy.licenseSummary = summarizeDatasetLicenses(records);
    }
    if (isVerifiedDatasetsEnabled()) {
      const verification = await computeVerifiedStatus(this.store, tenantId, datasetId, {
        forceFreshness: false,
      });
      copy.verification = verification;
      copy.verifiedAt = verification.verifiedAt;
    }
    return this.sanitizeDatasetForFlags(copy);
  }

  async generateDatasetVersion(input: {
    tenantId: string;
    datasetId: string;
    spaceIds: string[];
    datasetType?: DatasetType;
    maxRecords?: number;
    userId?: string | null;
  }): Promise<DatasetVersionRecord> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const dataset = await this.store.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    await this.store.updateDatasetStatus(input.tenantId, input.datasetId, 'generating');

    const drafts = [];
    const type = input.datasetType ?? dataset.datasetType;
    for (const spaceId of input.spaceIds) {
      const spaceDrafts = await this.generator.generateFromSpace({
        tenantId: input.tenantId,
        spaceId,
        datasetType: type,
        maxRecords: input.maxRecords ?? 50,
        resolveDomainLicense: (hostname) => this.store.getDomainDefaultLicense(input.tenantId, hostname),
      });
      drafts.push(...spaceDrafts);
    }

    const versions = await this.store.listVersions(input.tenantId, input.datasetId);
    const nextVersionNumber = versions.length > 0 ? versions[0].versionNumber + 1 : 1;

    const version = await this.store.createVersion({
      datasetId: input.datasetId,
      tenantId: input.tenantId,
      versionNumber: nextVersionNumber,
      recordCount: drafts.length,
      manifest: {
        generator: 'OriginZero Dataset Intelligence v1.0',
        datasetType: type,
        spaceIds: input.spaceIds,
        generatedAt: new Date().toISOString(),
      },
    });

    for (const d of drafts) {
      // Recheck governance before final record save
      if (d.sourceMetadata.isTrainingBlocked || d.sourceMetadata.governanceState !== 'INCLUDED') {
        continue;
      }
      await this.store.saveRecord({
        datasetId: input.datasetId,
        versionId: version.versionId,
        tenantId: input.tenantId,
        externalId: d.externalId,
        prompt: d.prompt,
        completion: d.completion,
        context: d.context,
        sourceUrl: d.sourceUrl ?? null,
        sourceFactId: d.sourceFactId ?? null,
        sourceLicense: d.sourceLicense ?? null,
        licenseSource: d.licenseSource ?? 'unknown',
        retrievedAt: d.retrievedAt ?? null,
        contentHash: d.contentHash ?? null,
        sourceMetadata: d.sourceMetadata as unknown as Record<string, unknown>,
        qualityScores: d.qualityScores,
        validationStatus: d.qualityScores.overallScore >= 70 ? 'approved' : 'pending_review',
      });
    }

    await this.store.updateDatasetStatus(input.tenantId, input.datasetId, 'ready');
    if (isDatasetFreshnessEnabled() || isVerifiedDatasetsEnabled()) {
      await evaluateDatasetFreshness(this.store, input.tenantId, input.datasetId, {force: true});
    }
    if (isVerifiedDatasetsEnabled()) {
      await computeVerifiedStatus(this.store, input.tenantId, input.datasetId, {forceFreshness: false});
    }
    void emitObservedTrace({
      tenantId: input.tenantId,
      projectId: dataset.projectId ?? null,
      actorId: input.userId ?? 'system',
      actorType: input.userId ? 'user' : 'system',
      operationType: 'dataset_generation',
      status: 'ok',
      datasetId: input.datasetId,
      datasetVersionId: version.versionId,
      spaceId: input.spaceIds[0] ?? null,
      durationMs: performance.now() - t0,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        datasetType: type,
        recordCount: version.recordCount,
      },
    });
    return version;
  }

  async listRecords(
    tenantId: string,
    datasetId: string,
    versionId?: string,
    options?: {
      status?: ValidationStatus;
      generationSource?: GenerationSource;
      license?: string;
      limit?: number;
    }
  ): Promise<DatasetRecordRecord[]> {
    return this.store.listRecords(tenantId, datasetId, versionId, options);
  }

  async updateRecordStatus(
    tenantId: string,
    recordId: string,
    status: ValidationStatus,
    notes?: string | null
  ): Promise<DatasetRecordRecord | null> {
    const updated = await this.store.updateRecordStatus(tenantId, recordId, status, notes);
    if (updated && (isDatasetFreshnessEnabled() || isVerifiedDatasetsEnabled())) {
      await this.store.invalidateDatasetFreshness(tenantId, updated.datasetId);
      if (isVerifiedDatasetsEnabled()) {
        await computeVerifiedStatus(this.store, tenantId, updated.datasetId, {forceFreshness: true});
      }
    }
    return updated;
  }

  async updateRecordContent(
    tenantId: string,
    recordId: string,
    patch: {prompt?: string; completion?: string; context?: string | null}
  ): Promise<DatasetRecordRecord | null> {
    const updated = await this.store.updateRecordContent(tenantId, recordId, patch);
    if (updated && (isDatasetFreshnessEnabled() || isVerifiedDatasetsEnabled())) {
      await this.store.invalidateDatasetFreshness(tenantId, updated.datasetId);
      if (isVerifiedDatasetsEnabled()) {
        await computeVerifiedStatus(this.store, tenantId, updated.datasetId, {forceFreshness: true});
      }
    }
    return updated;
  }

  async updateRecordLicense(
    tenantId: string,
    datasetId: string,
    recordId: string,
    sourceLicense: string | null
  ): Promise<DatasetRecordRecord | null> {
    const validSpdx = validateSpdxLicense(sourceLicense);
    const existing = await this.store.getRecordById(tenantId, recordId);
    if (!existing || existing.datasetId !== datasetId) {
      return null;
    }
    const updated = await this.store.updateRecordLicense(
      tenantId,
      recordId,
      validSpdx,
      validSpdx ? 'manual' : 'unknown'
    );
    if (updated && isVerifiedDatasetsEnabled()) {
      await computeVerifiedStatus(this.store, tenantId, datasetId, {forceFreshness: true});
    }
    return updated;
  }

  async bulkSetRecordLicense(
    tenantId: string,
    datasetId: string,
    input: {recordIds?: string[]; sourceLicense: string | null}
  ): Promise<{updatedCount: number; licenseSummary: DatasetLicenseSummary}> {
    const dataset = await this.store.getDatasetById(tenantId, datasetId);
    if (!dataset) {
      throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }
    const validSpdx = validateSpdxLicense(input.sourceLicense);
    const updatedCount = await this.store.bulkUpdateRecordLicenses(
      tenantId,
      datasetId,
      validSpdx,
      validSpdx ? 'manual' : 'unknown',
      input.recordIds
    );
    if (isVerifiedDatasetsEnabled()) {
      await computeVerifiedStatus(this.store, tenantId, datasetId, {forceFreshness: true});
    }
    const versions = await this.store.listVersions(tenantId, datasetId);
    const latestVer = versions[0];
    const records = latestVer
      ? await this.store.listRecords(tenantId, datasetId, latestVer.versionId, {limit: 5000})
      : [];
    return {
      updatedCount,
      licenseSummary: summarizeDatasetLicenses(records),
    };
  }

  async getDatasetFreshness(
    tenantId: string,
    datasetId: string,
    options?: {force?: boolean}
  ): Promise<DatasetFreshnessSummary> {
    return computeDatasetFreshness(this.store, tenantId, datasetId, options);
  }

  async getDatasetVerification(
    tenantId: string,
    datasetId: string
  ): Promise<DatasetVerificationStatus> {
    return computeVerifiedStatus(this.store, tenantId, datasetId, {forceFreshness: true});
  }

  async generateSyntheticRecords(input: {
    tenantId: string;
    datasetId: string;
    mode: SyntheticMode;
    count?: number;
    spaceIds?: string[];
    evalRunId?: string | null;
    seedRecords?: Array<{prompt: string; completion: string; context?: string | null}>;
    injectedCompletions?: string[];
    userId?: string | null;
    fetchImpl?: typeof fetch;
    pythonServiceUrl?: string;
    pythonServiceToken?: string;
  }): Promise<{
    version: DatasetVersionRecord;
    records: DatasetRecordRecord[];
    syntheticEngine: string;
  }> {
    if (!isSyntheticDataEnabled()) {
      throw new DatasetError(
        'Synthetic dataset generation is disabled. Enable SYNTHETIC_DATA_ENABLED=true to use it.',
        503,
        'SYNTHETIC_DATA_DISABLED'
      );
    }
    if (!isValidSyntheticMode(input.mode)) {
      throw new DatasetError(
        `Invalid synthetic mode "${String(input.mode)}". Expected one of: ${VALID_SYNTHETIC_MODES.join(', ')}.`,
        400,
        'INVALID_SYNTHETIC_MODE'
      );
    }
    const dataset = await this.store.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    const pythonUrl = (input.pythonServiceUrl ?? process.env.PYTHON_SERVICE_URL ?? '').replace(/\/+$/, '');
    const pythonToken = input.pythonServiceToken ?? process.env.PYTHON_SERVICE_TOKEN ?? '';
    if (!pythonUrl || !pythonToken) {
      throw new DatasetError(
        'Python sidecar is not configured (PYTHON_SERVICE_URL and PYTHON_SERVICE_TOKEN are required).',
        503,
        'PYTHON_SIDECAR_UNAVAILABLE'
      );
    }

    const targetCount = Math.max(1, Math.min(200, Math.floor(Number(input.count ?? 10))));
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();

    // Gather seed examples from existing dataset version or caller-provided seeds.
    let seeds: Array<{prompt: string; completion: string; context?: string | null}> =
      Array.isArray(input.seedRecords) ? input.seedRecords.slice(0, 100) : [];

    if (seeds.length === 0) {
      const existing = await this.store.listRecords(input.tenantId, input.datasetId, undefined, {limit: 50});
      seeds = existing
        .filter((r) => !r.sourceMetadata.isTrainingBlocked && r.sourceMetadata.governanceState === 'INCLUDED')
        .map((r) => ({prompt: r.prompt, completion: r.completion, context: r.context}));
    }

    if (seeds.length === 0 && input.spaceIds && input.spaceIds.length > 0) {
      for (const spaceId of input.spaceIds.slice(0, 5)) {
        const drafts = await this.generator.generateFromSpace({
          tenantId: input.tenantId,
          spaceId,
          datasetType: dataset.datasetType,
          maxRecords: Math.min(25, targetCount),
        });
        for (const d of drafts) {
          if (!d.sourceMetadata.isTrainingBlocked && d.sourceMetadata.governanceState === 'INCLUDED') {
            seeds.push({prompt: d.prompt, completion: d.completion, context: d.context});
          }
        }
      }
    }

    const fetchFn = input.fetchImpl ?? fetch;
    const response = await fetchFn(`${pythonUrl}/v1/synthesize-dataset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OriginZero-Python-Token': pythonToken,
      },
      body: JSON.stringify({
        mode: input.mode,
        count: targetCount,
        dataset_name: dataset.name,
        seeds,
        eval_run_id: input.evalRunId ?? null,
        injected_completions: input.injectedCompletions ?? null,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new DatasetError(
        `Synthetic sidecar failed (${response.status}): ${detail.slice(0, 200) || 'unknown error'}`,
        502,
        'SYNTHETIC_SIDECAR_ERROR'
      );
    }

    const payload = (await response.json()) as {
      records?: Array<{prompt: string; completion: string; context?: string | null; metadata?: Record<string, unknown>}>;
      engine?: string;
    };
    const generated = Array.isArray(payload.records) ? payload.records : [];
    const syntheticEngine = typeof payload.engine === 'string' && payload.engine ? payload.engine : 'distilabel-local';

    const versions = await this.store.listVersions(input.tenantId, input.datasetId);
    const nextVersionNumber = versions.length > 0 ? versions[0].versionNumber + 1 : 1;

    const version = await this.store.createVersion({
      datasetId: input.datasetId,
      tenantId: input.tenantId,
      versionNumber: nextVersionNumber,
      recordCount: generated.length,
      manifest: {
        generator: `OriginZero Synthetic Dataset (${syntheticEngine})`,
        generationSource: 'synthetic',
        mode: input.mode,
        evalRunId: input.evalRunId ?? null,
        autoApproved: false,
        generatedAt: new Date().toISOString(),
      },
    });

    const savedRecords: DatasetRecordRecord[] = [];
    for (let i = 0; i < generated.length; i += 1) {
      const item = generated[i];
      const prompt = String(item?.prompt ?? '').trim();
      const completion = String(item?.completion ?? '').trim();
      if (!prompt || !completion) continue;

      const context = item?.context ? String(item.context) : null;
      const sourceMetadata = {
        artifactId: `synthetic_${input.mode}`,
        artifactVersionId: version.versionId,
        spaceId: input.spaceIds?.[0] ?? 'synthetic',
        blockIds: [] as string[],
        chunkIds: [] as string[],
        governanceState: 'INCLUDED',
        isRedacted: false,
        isTrainingBlocked: false,
        sourceFilename: `synthetic:${input.mode}`,
        syntheticMode: input.mode,
        syntheticEngine,
      };
      const qualityScores = this.qualityEngine.evaluateRecord({
        prompt,
        completion,
        context,
        sourceMetadata,
      });

      // Synthetic records MUST ALWAYS enter the review queue as pending_review.
      const saved = await this.store.saveRecord({
        datasetId: input.datasetId,
        versionId: version.versionId,
        tenantId: input.tenantId,
        externalId: `syn_${input.mode}_${crypto.randomUUID().slice(0, 8)}_${i + 1}`,
        prompt,
        completion,
        context,
        sourceMetadata,
        qualityScores,
        validationStatus: 'pending_review',
        generationSource: 'synthetic',
        reviewNotes: 'Generated synthetically — requires human approval before training export.',
      });
      savedRecords.push(saved);
    }

    await this.store.updateDatasetStatus(input.tenantId, input.datasetId, 'ready');
    void emitObservedTrace({
      tenantId: input.tenantId,
      projectId: dataset.projectId ?? null,
      actorId: input.userId ?? 'system',
      actorType: input.userId ? 'user' : 'system',
      operationType: 'dataset_generation',
      status: 'ok',
      datasetId: input.datasetId,
      datasetVersionId: version.versionId,
      durationMs: performance.now() - t0,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        generationSource: 'synthetic',
        mode: input.mode,
        engine: syntheticEngine,
        recordCount: savedRecords.length,
        autoApproved: false,
      },
    });

    return {version, records: savedRecords, syntheticEngine};
  }

  async generateFromGieClaims(input: {
    tenantId: string;
    datasetId: string;
    claims: ClaimRecord[];
    evidenceByClaimId: Map<string, ClaimEvidenceRecord[]>;
    maxRecords?: number;
    domainLabel?: string | null;
    spaceId?: string | null;
    userId?: string | null;
  }): Promise<{
    version: DatasetVersionRecord;
    records: DatasetRecordRecord[];
    summary: {eligible: number; blocked: number; byStatus: Record<string, number>};
    syntheticEngine: string;
  }> {
    const dataset = await this.store.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const summary = summarizeClaimBackedEligibility(input.claims, input.evidenceByClaimId);
    const examples = generateClaimBackedExamples({
      tenantId: input.tenantId,
      claims: input.claims,
      evidenceByClaimId: input.evidenceByClaimId,
      maxRecords: input.maxRecords,
      domainLabel: input.domainLabel,
      spaceId: input.spaceId,
    });

    if (examples.length === 0) {
      throw new DatasetError(
        `No training-eligible verified GIE claims found (${summary.eligible} eligible, ${summary.blocked} blocked).`,
        400,
        'NO_ELIGIBLE_CLAIMS'
      );
    }

    const syntheticEngine = 'originzero-gie-claim-backed-v1';
    const versions = await this.store.listVersions(input.tenantId, input.datasetId);
    const nextVersionNumber = versions.length > 0 ? versions[0].versionNumber + 1 : 1;

    const version = await this.store.createVersion({
      datasetId: input.datasetId,
      tenantId: input.tenantId,
      versionNumber: nextVersionNumber,
      recordCount: examples.length,
      manifest: {
        generator: `OriginZero GIE Claim-Backed Bridge (${syntheticEngine})`,
        generationSource: 'synthetic',
        mode: 'claim_backed_qa',
        syntheticEngine,
        eligibleCount: summary.eligible,
        blockedCount: summary.blocked,
        byStatus: summary.byStatus,
        autoApproved: false,
        generatedAt: new Date().toISOString(),
      },
    });

    const savedRecords: DatasetRecordRecord[] = [];
    for (const ex of examples) {
      // Claim-backed records ALWAYS enter the review queue as pending_review.
      const saved = await this.store.saveRecord({
        datasetId: input.datasetId,
        versionId: version.versionId,
        tenantId: input.tenantId,
        externalId: ex.externalId,
        prompt: ex.prompt,
        completion: ex.completion,
        context: ex.context,
        sourceMetadata: {...ex.sourceMetadata},
        qualityScores: ex.qualityScores,
        validationStatus: 'pending_review',
        generationSource: 'synthetic',
        reviewNotes: `Generated from GIE claim ${ex.claimId} (${ex.verificationStatus}) — requires human approval before training export.`,
      });
      savedRecords.push(saved);
    }

    await this.store.updateDatasetStatus(input.tenantId, input.datasetId, 'ready');
    void emitObservedTrace({
      tenantId: input.tenantId,
      projectId: dataset.projectId ?? null,
      actorId: input.userId ?? 'system',
      actorType: input.userId ? 'user' : 'system',
      operationType: 'dataset_generation',
      status: 'ok',
      datasetId: input.datasetId,
      datasetVersionId: version.versionId,
      durationMs: performance.now() - t0,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        generationSource: 'synthetic',
        mode: 'claim_backed_qa',
        engine: syntheticEngine,
        recordCount: savedRecords.length,
        eligibleCount: summary.eligible,
        blockedCount: summary.blocked,
        autoApproved: false,
      },
    });

    return {version, records: savedRecords, summary, syntheticEngine};
  }

  async exportDataset(
    tenantId: string,
    datasetId: string,
    versionId?: string,
    format: ExportFormat = 'jsonl',
    options?: {split?: DatasetSplit; splitRatio?: number}
  ): Promise<{contentType: string; body: string; split: DatasetSplit; splitRatio: number; recordCount: number}> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const versions = await this.store.listVersions(tenantId, datasetId);
    if (versions.length === 0) {
      throw new DatasetError('No dataset versions available for export.', 404, 'VERSION_NOT_FOUND');
    }
    const targetVersion = versionId
      ? versions.find((v) => v.versionId === versionId)
      : versions[0];
    if (!targetVersion) {
      throw new DatasetError('Dataset version not found.', 404, 'VERSION_NOT_FOUND');
    }

    const records = await this.store.listRecords(tenantId, datasetId, targetVersion.versionId, {limit: 5000});
    // Recheck governance on export
    const validRecords = records.filter(
      (r) =>
        !r.sourceMetadata.isTrainingBlocked && r.sourceMetadata.governanceState === 'INCLUDED'
    );
    const split: DatasetSplit = options?.split ?? 'all';
    const splitRatio = normalizeSplitRatio(options?.splitRatio);
    const manifestMeta: Record<string, unknown> = {
      datasetId,
      versionNumber: targetVersion.versionNumber,
    };
    if (format === 'manifest' && isVerifiedDatasetsEnabled()) {
      const verification = await computeVerifiedStatus(this.store, tenantId, datasetId, {
        forceFreshness: true,
      });
      if (verification.verified) {
        manifestMeta.verification = verification;
      }
    }
    const exported = this.exporter.exportDataset(
      validRecords,
      format,
      manifestMeta,
      {split, splitRatio}
    );
    void emitObservedTrace({
      tenantId,
      operationType: 'dataset_export',
      status: 'ok',
      datasetId,
      datasetVersionId: targetVersion.versionId,
      durationMs: performance.now() - t0,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        format,
        split,
        splitRatio,
        exportedRecords: exported.recordCount,
        filteredRecords: records.length - validRecords.length,
      },
    });
    return exported;
  }

  async deleteDataset(tenantId: string, datasetId: string): Promise<boolean> {
    return this.store.deleteDataset(tenantId, datasetId);
  }

  // ── Phase 5: Lineage, Staleness, Re-retrieval & Drift Triggers ─────────────

  async getStalenessSummary(
    tenantId: string,
    datasetId: string,
    versionId?: string
  ): Promise<DatasetStalenessSummary | null> {
    return this.store.getDatasetStalenessSummary(tenantId, datasetId, versionId);
  }

  async updateDriftThreshold(
    tenantId: string,
    datasetId: string,
    driftThresholdPct: number | null
  ): Promise<DatasetRecord | null> {
    if (
      driftThresholdPct !== null &&
      (!Number.isFinite(driftThresholdPct) || driftThresholdPct < 1 || driftThresholdPct > 100)
    ) {
      throw new DatasetError(
        'driftThresholdPct must be between 1 and 100, or null to disable.',
        400,
        'INVALID_DRIFT_THRESHOLD'
      );
    }
    const clean = driftThresholdPct === null ? null : Math.trunc(driftThresholdPct);
    return this.store.updateDatasetDriftThreshold(tenantId, datasetId, clean);
  }

  async propagateFactDelta(input: {
    tenantId?: string | null;
    sourceUrl: string;
    deltaId: string;
    detectedAt?: string;
    lineageEnabled?: boolean;
    driftTriggersEnabled?: boolean;
    alertingService?: AlertingService | null;
    monitoringScheduler?: MonitoringScheduler | null;
  }): Promise<{
    updatedRecords: number;
    affectedDatasets: DatasetStalenessSummary[];
    alertsTriggered: number;
  }> {
    const lineageEnabled =
      input.lineageEnabled ??
      process.env.ORIGINZERO_DATASET_LINEAGE_ENABLED?.trim().toLowerCase() === 'true';
    const freshnessEnabled = isDatasetFreshnessEnabled();
    const verifiedEnabled = isVerifiedDatasetsEnabled();
    if (!lineageEnabled && !freshnessEnabled && !verifiedEnabled) {
      return {updatedRecords: 0, affectedDatasets: [], alertsTriggered: 0};
    }

    const driftEnabled =
      input.driftTriggersEnabled ??
      process.env.ORIGINZERO_DRIFT_TRIGGERS_ENABLED?.trim().toLowerCase() === 'true';

    const marked = await this.store.markRecordsStaleBySourceUrl({
      tenantId: input.tenantId,
      sourceUrl: input.sourceUrl,
      staleDeltaId: input.deltaId,
      staleAt: input.detectedAt,
    });

    const summaries: DatasetStalenessSummary[] = [];
    let alertsTriggered = 0;

    for (const ref of marked.affectedDatasets) {
      const summary = await this.store.getDatasetStalenessSummary(ref.tenantId, ref.datasetId);
      if (!summary) continue;
      summaries.push(summary);

      if (freshnessEnabled || verifiedEnabled) {
        await evaluateDatasetFreshness(this.store, ref.tenantId, ref.datasetId, {force: true});
      }
      if (verifiedEnabled) {
        await computeVerifiedStatus(this.store, ref.tenantId, ref.datasetId, {forceFreshness: false});
      }

      if (driftEnabled && summary.breached && input.alertingService) {
        await input.alertingService.triggerAlert({
          tenantId: ref.tenantId,
          sourceComponent: 'dataset_drift',
          severity: summary.stalePct >= 50 ? 'critical' : 'warning',
          title: `Dataset drift threshold exceeded (${summary.stalePct}% stale)`,
          description: `${summary.staleRecords} of ${summary.totalRecords} records in dataset ${ref.datasetId} became stale after source change delta ${input.deltaId} (${input.sourceUrl}). Threshold: ${summary.driftThresholdPct}%.`,
          metricName: 'dataset_stale_pct',
          thresholdValue: summary.driftThresholdPct,
          actualValue: summary.stalePct,
          affectedResourceType: 'dataset',
          affectedResourceId: ref.datasetId,
          channels: ['dashboard'],
        });
        alertsTriggered += 1;

        if (input.monitoringScheduler) {
          await input.monitoringScheduler
            .handleEventTrigger({
              tenantId: ref.tenantId,
              eventType: 'on_source_update',
              resourceId: ref.datasetId,
            })
            .catch(() => {});
        }
      }
    }

    return {
      updatedRecords: marked.updatedCount,
      affectedDatasets: summaries,
      alertsTriggered,
    };
  }

  async reRetrieveStaleSources(input: {
    tenantId: string;
    datasetId: string;
    engine: IntelligenceEngine;
    userId?: string | null;
    allowLoopbackForTests?: boolean;
  }): Promise<{
    version: DatasetVersionRecord;
    refreshedCount: number;
    refreshedUrls: string[];
    totalRecords: number;
  }> {
    const dataset = await this.store.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    const versions = await this.store.listVersions(input.tenantId, input.datasetId);
    if (versions.length === 0) {
      throw new DatasetError('Dataset has no versions to refresh.', 404, 'VERSION_NOT_FOUND');
    }
    const latestVersion = versions[0];
    const existingRecords = await this.store.listRecords(
      input.tenantId,
      input.datasetId,
      latestVersion.versionId,
      {limit: 5000}
    );

    const freshnessEval =
      isDatasetFreshnessEnabled() || isVerifiedDatasetsEnabled()
        ? await evaluateDatasetFreshness(this.store, input.tenantId, input.datasetId, {
            versionId: latestVersion.versionId,
            force: true,
          })
        : null;

    const isRecordStale = (rec: DatasetRecordRecord): boolean =>
      Boolean(rec.staleAt) || Boolean(freshnessEval?.staleRecordIds.has(rec.recordId));

    const staleUrls = Array.from(
      new Set(
        existingRecords
          .filter((r) => isRecordStale(r) && Boolean(r.sourceUrl || r.sourceMetadata?.sourceUrl))
          .map((r) => String(r.sourceUrl || r.sourceMetadata?.sourceUrl))
      )
    );

    if (staleUrls.length === 0) {
      throw new DatasetError('No stale source URLs found in the latest dataset version.', 400, 'NO_STALE_SOURCES');
    }

    const freshContentByUrl = new Map<string, string>();
    const ssrfOptions = input.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined;

    for (const url of staleUrls) {
      try {
        normalizeAndValidateUrlSyntax(url, ssrfOptions);
      } catch (err) {
        if (err instanceof SsrfBlockedError) {
          throw new DatasetError(`Blocked URL during re-retrieval: ${err.message}`, 400, 'SSRF_BLOCKED');
        }
        throw err;
      }
      const res = await input.engine.retrieve({
        tenantId: input.tenantId,
        projectId: dataset.projectId ?? null,
        url,
        policy: 'max_freshness',
        bypassCache: true,
        ssrfOptions,
      });
      if (res.decision?.resultStatus === 'success' && res.markdown.trim()) {
        freshContentByUrl.set(url, res.markdown.trim());
      }
    }

    const nextVersionNumber = latestVersion.versionNumber + 1;
    const retrievedNow = new Date().toISOString();
    const newVersion = await this.store.createVersion({
      datasetId: input.datasetId,
      tenantId: input.tenantId,
      versionNumber: nextVersionNumber,
      recordCount: existingRecords.length,
      manifest: {
        generator: 'OriginZero Fact-Delta Refresh v1.0',
        parentVersionId: latestVersion.versionId,
        parentVersionNumber: latestVersion.versionNumber,
        refreshedUrls: Array.from(freshContentByUrl.keys()),
        generatedAt: retrievedNow,
      },
    });

    let refreshedCount = 0;
    for (const rec of existingRecords) {
      const url = rec.sourceUrl || rec.sourceMetadata?.sourceUrl || null;
      const freshMarkdown = url ? freshContentByUrl.get(url) : undefined;
      if (isRecordStale(rec) && freshMarkdown) {
        refreshedCount += 1;
        const newHash = sha256Hex(freshMarkdown);
        const updatedMeta = {
          ...(rec.sourceMetadata as unknown as Record<string, unknown>),
          retrievedAt: retrievedNow,
          contentHash: newHash,
        };
        const qualityScores = this.qualityEngine.evaluateRecord({
          prompt: rec.prompt,
          completion: freshMarkdown.slice(0, 4000),
          context: rec.context ? freshMarkdown.slice(0, 4000) : null,
          sourceMetadata: updatedMeta,
        });
        await this.store.saveRecord({
          datasetId: input.datasetId,
          versionId: newVersion.versionId,
          tenantId: input.tenantId,
          externalId: `${rec.externalId}_v${nextVersionNumber}`,
          prompt: rec.prompt,
          completion: freshMarkdown.slice(0, 4000),
          context: rec.context ? freshMarkdown.slice(0, 4000) : null,
          sourceMetadata: updatedMeta,
          qualityScores,
          // Refreshed records always require human review before training export
          validationStatus: 'pending_review',
          generationSource: rec.generationSource,
          sourceUrl: url,
          sourceFactId: rec.sourceFactId ?? null,
          staleAt: null,
          staleDeltaId: null,
          sourceLicense: rec.sourceLicense ?? null,
          licenseSource: rec.licenseSource ?? 'unknown',
          retrievedAt: retrievedNow,
          contentHash: newHash,
          reviewNotes: `Re-retrieved from ${url} in v${nextVersionNumber}`,
        });
      } else {
        await this.store.saveRecord({
          datasetId: input.datasetId,
          versionId: newVersion.versionId,
          tenantId: input.tenantId,
          externalId: rec.externalId,
          prompt: rec.prompt,
          completion: rec.completion,
          context: rec.context,
          sourceMetadata: rec.sourceMetadata as unknown as Record<string, unknown>,
          qualityScores: rec.qualityScores,
          validationStatus: rec.validationStatus,
          generationSource: rec.generationSource,
          sourceUrl: rec.sourceUrl ?? null,
          sourceFactId: rec.sourceFactId ?? null,
          staleAt: rec.staleAt ?? null,
          staleDeltaId: rec.staleDeltaId ?? null,
          sourceLicense: rec.sourceLicense ?? null,
          licenseSource: rec.licenseSource ?? 'unknown',
          retrievedAt: rec.retrievedAt ?? null,
          contentHash: rec.contentHash ?? null,
          reviewNotes: rec.reviewNotes,
        });
      }
    }

    if (isDatasetFreshnessEnabled() || isVerifiedDatasetsEnabled()) {
      await evaluateDatasetFreshness(this.store, input.tenantId, input.datasetId, {force: true});
    }
    if (isVerifiedDatasetsEnabled()) {
      await computeVerifiedStatus(this.store, input.tenantId, input.datasetId, {forceFreshness: false});
    }

    return {
      version: newVersion,
      refreshedCount,
      refreshedUrls: Array.from(freshContentByUrl.keys()),
      totalRecords: existingRecords.length,
    };
  }
}
