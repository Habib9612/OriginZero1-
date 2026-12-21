/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Service.
 */
import type {SpacesService} from '../spaces/spacesService.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import {DatasetStore} from './datasetStore.ts';
import {DatasetGenerator} from './datasetGenerator.ts';
import {DatasetQualityEngine} from './datasetQualityEngine.ts';
import {DatasetExporter, type ExportFormat} from './datasetExporter.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import {
  DatasetError,
  type DatasetRecord,
  type DatasetRecordRecord,
  type DatasetType,
  type DatasetVersionRecord,
  type ValidationStatus,
} from './types.ts';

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
    options?: {status?: ValidationStatus; limit?: number}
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

  async exportDataset(
    tenantId: string,
    datasetId: string,
    versionId?: string,
    format: ExportFormat = 'jsonl'
  ): Promise<{contentType: string; body: string}> {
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
    const exported = this.exporter.exportDataset(validRecords, format, {
      datasetId,
      versionNumber: targetVersion.versionNumber,
    });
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
        exportedRecords: validRecords.length,
        filteredRecords: records.length - validRecords.length,
      },
    });
    return exported;
  }

  async deleteDataset(tenantId: string, datasetId: string): Promise<boolean> {
    return this.store.deleteDataset(tenantId, datasetId);
  }
}
