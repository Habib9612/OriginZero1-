/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Service.
 */
import crypto from 'node:crypto';
import type {SpacesService} from '../spaces/spacesService.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import {DatasetStore} from './datasetStore.ts';
import {DatasetGenerator} from './datasetGenerator.ts';
import {DatasetQualityEngine} from './datasetQualityEngine.ts';
import {DatasetExporter, normalizeSplitRatio, type ExportFormat} from './datasetExporter.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import {
  DatasetError,
  type DatasetRecord,
  type DatasetRecordRecord,
  type DatasetSplit,
  type DatasetType,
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

  async listDatasets(tenantId: string, projectId?: string | null): Promise<DatasetRecord[]> {
    return this.store.listDatasets(tenantId, projectId);
  }

  async getDataset(tenantId: string, datasetId: string): Promise<DatasetRecord | null> {
    return this.store.getDatasetById(tenantId, datasetId);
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
        sourceMetadata: d.sourceMetadata as unknown as Record<string, unknown>,
        qualityScores: d.qualityScores,
        validationStatus: d.qualityScores.overallScore >= 70 ? 'approved' : 'pending_review',
      });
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
    options?: {status?: ValidationStatus; generationSource?: GenerationSource; limit?: number}
  ): Promise<DatasetRecordRecord[]> {
    return this.store.listRecords(tenantId, datasetId, versionId, options);
  }

  async updateRecordStatus(
    tenantId: string,
    recordId: string,
    status: ValidationStatus,
    notes?: string | null
  ): Promise<DatasetRecordRecord | null> {
    return this.store.updateRecordStatus(tenantId, recordId, status, notes);
  }

  async updateRecordContent(
    tenantId: string,
    recordId: string,
    patch: {prompt?: string; completion?: string; context?: string | null}
  ): Promise<DatasetRecordRecord | null> {
    return this.store.updateRecordContent(tenantId, recordId, patch);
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
        response.status === 401 || response.status === 403 ? 502 : 502,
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
    const exported = this.exporter.exportDataset(
      validRecords,
      format,
      {
        datasetId,
        versionNumber: targetVersion.versionNumber,
      },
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
}
