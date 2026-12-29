/**
 * OriginZero Model Intelligence — Phase 7 Dataset Generator.
 *
 * Generates Q&A, instruction, retrieval eval, and context-QA examples from
 * authorized Knowledge Spaces and document extractions while strictly enforcing
 * governance rules (`TRAINING_BLOCKED`, `EXCLUDED`, latest `REDACTED`).
 */
import {canonicalizeTemporalUrl, sha256Hex} from '../../temporal/normalizer.ts';
import type {SpacesService} from '../spaces/spacesService.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import type {DatasetType, DatasetSourceLineage, LicenseSource, QualityScores} from './types.ts';
import {DatasetQualityEngine} from './datasetQualityEngine.ts';
import {isDatasetFreshnessEnabled} from './freshness.ts';
import {detectRecordLicense, isLicenseTrackingEnabled} from './license.ts';
import {isVerifiedDatasetsEnabled} from './verification.ts';

export interface GeneratedExampleDraft {
  externalId: string;
  prompt: string;
  completion: string;
  context: string | null;
  sourceUrl?: string | null;
  sourceFactId?: string | null;
  sourceLicense?: string | null;
  licenseSource?: LicenseSource;
  retrievedAt?: string | null;
  contentHash?: string | null;
  sourceMetadata: DatasetSourceLineage;
  qualityScores: QualityScores;
}

export class DatasetGenerator {
  private readonly spacesService: SpacesService;
  private readonly retrievalStore: RetrievalStore;
  private readonly qualityEngine: DatasetQualityEngine;

  constructor(options: {spacesService: SpacesService; retrievalStore: RetrievalStore}) {
    this.spacesService = options.spacesService;
    this.retrievalStore = options.retrievalStore;
    this.qualityEngine = new DatasetQualityEngine();
  }

  async generateFromSpace(input: {
    tenantId: string;
    spaceId: string;
    datasetType: DatasetType;
    maxRecords?: number;
    lineageEnabled?: boolean;
    resolveDomainLicense?: (hostname: string) => Promise<string | null>;
  }): Promise<GeneratedExampleDraft[]> {
    const lineageEnabled =
      input.lineageEnabled ??
      (process.env.ORIGINZERO_DATASET_LINEAGE_ENABLED?.trim().toLowerCase() === 'true' ||
        isDatasetFreshnessEnabled() ||
        isVerifiedDatasetsEnabled());
    const licenseEnabled = isLicenseTrackingEnabled() || isVerifiedDatasetsEnabled();

    const space = await this.spacesService.getSpace(input.tenantId, input.spaceId);
    if (!space || space.status === 'deleted') {
      return [];
    }

    const spaceDocsRes = await this.spacesService.store.listSpaceDocuments(input.tenantId, input.spaceId);
    const limit = Math.max(1, Math.min(500, input.maxRecords ?? 50));
    const drafts: GeneratedExampleDraft[] = [];

    for (const m of spaceDocsRes.documents) {
      if (drafts.length >= limit) break;

      // CRITICAL GOVERNANCE CHECK: Training Blocked or Excluded
      if (m.isTrainingBlocked || m.governanceState !== 'INCLUDED') {
        continue;
      }

      if (!m.extractionId) continue;
      const details = await this.retrievalStore.getExtractionDetails(input.tenantId, m.extractionId);
      if (!details || !details.blocks || details.blocks.length === 0) continue;

      // If document is redacted, use the latest redacted block content if available
      let contentBlocks = details.blocks;
      if (m.isRedacted) {
        const redactedRes = await this.spacesService.store.getLatestRedactionResult(
          input.tenantId,
          input.spaceId,
          m.artifactVersionId
        );
        if (redactedRes && Array.isArray(redactedRes.redactedBlocks) && redactedRes.redactedBlocks.length > 0) {
          contentBlocks = redactedRes.redactedBlocks as any[];
        }
      }

      const artifact = details.artifact;
      const version = details.version;
      const docMeta = details.extraction.documentMetadata ?? {};

      let resolvedSourceUrl: string | null = null;
      if (lineageEnabled) {
        const candidateUrl =
          (typeof artifact.metadata?.sourceUrl === 'string' && artifact.metadata.sourceUrl.trim()) ||
          (typeof artifact.metadata?.url === 'string' && artifact.metadata.url.trim()) ||
          (typeof docMeta?.sourceUrl === 'string' && docMeta.sourceUrl.trim()) ||
          (typeof docMeta?.url === 'string' && docMeta.url.trim()) ||
          null;
        if (candidateUrl) {
          try {
            resolvedSourceUrl = canonicalizeTemporalUrl(candidateUrl, {
              allowLoopbackForTests: true,
            }).canonicalUrl;
          } catch {
            resolvedSourceUrl = candidateUrl;
          }
        }
      }

      const resolvedRetrievedAt = lineageEnabled
        ? (typeof artifact.metadata?.retrievedAt === 'string' && artifact.metadata.retrievedAt) ||
          (typeof docMeta?.retrievedAt === 'string' && docMeta.retrievedAt) ||
          version.createdAt ||
          artifact.createdAt ||
          null
        : null;

      const resolvedContentHash = lineageEnabled
        ? (typeof artifact.metadata?.contentHash === 'string' && artifact.metadata.contentHash) ||
          (typeof docMeta?.contentHash === 'string' && docMeta.contentHash) ||
          version.sha256 ||
          artifact.latestSha256 ||
          null
        : null;

      let detectedLicense: {sourceLicense: string | null; licenseSource: LicenseSource} = {
        sourceLicense: null,
        licenseSource: 'unknown',
      };
      if (licenseEnabled) {
        const declaredList: unknown[] = [
          artifact.metadata?.license,
          artifact.metadata?.spdxLicense,
          artifact.metadata?.licenseUrl,
          docMeta?.license,
          docMeta?.licenseUrl,
          docMeta?.jsonLdLicense,
          docMeta?.feedLicense,
          ...(Array.isArray(docMeta?.declaredLicenses) ? docMeta.declaredLicenses : []),
        ];
        const inferredList: unknown[] = [
          artifact.metadata?.domainLicense,
          docMeta?.domainLicense,
        ];
        if (resolvedSourceUrl && input.resolveDomainLicense) {
          try {
            const host = new URL(resolvedSourceUrl).hostname;
            const domainLic = await input.resolveDomainLicense(host);
            if (domainLic) inferredList.push(domainLic);
          } catch {
            // ignore invalid URL
          }
        }
        detectedLicense = detectRecordLicense({
          declaredCandidates: declaredList,
          inferredCandidates: inferredList,
        });
      }

      // Group text blocks into meaningful Q&A or instruction pairs
      for (let i = 0; i < contentBlocks.length; i++) {
        if (drafts.length >= limit) break;
        const b = contentBlocks[i];
        const text = String(b.contentText ?? '').trim();
        if (text.length < 20) continue;

        const heading =
          i > 0 && contentBlocks[i - 1].blockType === 'heading'
            ? String(contentBlocks[i - 1].contentText ?? '')
            : artifact.originalFilename;

        let prompt = '';
        let completion = '';

        if (input.datasetType === 'instruction') {
          prompt = `Summarize or explain the following section from "${heading}":\n\n${text.slice(0, 400)}`;
          completion = text;
        } else if (input.datasetType === 'retrieval_eval') {
          prompt = text.slice(0, 100);
          completion = text;
        } else {
          // Default Q&A / Context QA
          prompt = `What does the document state regarding "${heading.slice(0, 60)}"?`;
          completion = text;
        }

        const sourceFactId =
          lineageEnabled && resolvedSourceUrl
            ? `fact_${sha256Hex(`${resolvedSourceUrl}::${artifact.artifactId}::${b.blockId}`).slice(0, 16)}`
            : null;

        const sourceMetadata: DatasetSourceLineage = {
          artifactId: artifact.artifactId,
          artifactVersionId: version.versionId,
          extractionId: m.extractionId,
          spaceId: input.spaceId,
          blockIds: [b.blockId],
          chunkIds: [],
          governanceState: m.governanceState,
          isRedacted: m.isRedacted,
          isTrainingBlocked: m.isTrainingBlocked,
          sourceFilename: artifact.originalFilename,
          ...(resolvedSourceUrl ? {sourceUrl: resolvedSourceUrl} : {}),
          ...(sourceFactId ? {sourceFactId} : {}),
          ...(resolvedRetrievedAt ? {retrievedAt: resolvedRetrievedAt} : {}),
          ...(resolvedContentHash ? {contentHash: resolvedContentHash} : {}),
          ...(licenseEnabled
            ? {
                sourceLicense: detectedLicense.sourceLicense,
                licenseSource: detectedLicense.licenseSource,
              }
            : {}),
        };

        const qualityScores = this.qualityEngine.evaluateRecord({
          prompt,
          completion,
          context: text,
          sourceMetadata: sourceMetadata as unknown as Record<string, unknown>,
        });

        drafts.push({
          externalId: `gen_${artifact.artifactId}_${b.blockId}`,
          prompt,
          completion,
          context: input.datasetType === 'context_qa' ? text : null,
          sourceUrl: resolvedSourceUrl,
          sourceFactId,
          ...(licenseEnabled
            ? {
                sourceLicense: detectedLicense.sourceLicense,
                licenseSource: detectedLicense.licenseSource,
              }
            : {}),
          ...(resolvedRetrievedAt ? {retrievedAt: resolvedRetrievedAt} : {}),
          ...(resolvedContentHash ? {contentHash: resolvedContentHash} : {}),
          sourceMetadata,
          qualityScores,
        });
      }
    }

    return drafts;
  }
}
