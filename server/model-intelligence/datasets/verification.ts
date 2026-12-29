/**
 * OriginZero Model Intelligence — Phase 12 Verified Dataset Badge Engine.
 */
import type {DatasetStore} from './datasetStore.ts';
import {evaluateDatasetFreshness} from './freshness.ts';
import {
  DatasetError,
  type DatasetRecordRecord,
  type DatasetVerificationStatus,
} from './types.ts';

export function isVerifiedDatasetsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_VERIFIED_DATASETS?.trim().toLowerCase() === 'true';
}

export function getVerifiedQualityThreshold(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.ORIGINZERO_VERIFIED_QUALITY_THRESHOLD ?? 70);
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? raw : 70;
}

export function hasRecordProvenance(r: DatasetRecordRecord): boolean {
  const sourceUrl = (r.sourceUrl ?? r.sourceMetadata?.sourceUrl ?? '').trim();
  const retrievedAt = (r.retrievedAt ?? r.sourceMetadata?.retrievedAt ?? '').trim();
  const contentHash = (r.contentHash ?? r.sourceMetadata?.contentHash ?? '').trim();
  return Boolean(sourceUrl && retrievedAt && contentHash);
}

export function hasKnownLicense(r: DatasetRecordRecord): boolean {
  const license = (r.sourceLicense ?? '').trim();
  const source = r.licenseSource ?? 'unknown';
  return Boolean(license) && source !== 'unknown';
}

export async function computeVerifiedStatus(
  store: DatasetStore,
  tenantId: string,
  datasetId: string,
  options: {
    now?: Date;
    forceFreshness?: boolean;
    qualityThreshold?: number;
    defaultStalenessDays?: number;
  } = {}
): Promise<DatasetVerificationStatus> {
  const dataset = await store.getDatasetById(tenantId, datasetId);
  if (!dataset) {
    throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
  }

  const qualityThreshold = options.qualityThreshold ?? getVerifiedQualityThreshold();
  const nowDate = options.now ?? new Date();
  const nowIso = nowDate.toISOString();

  const versions = await store.listVersions(tenantId, datasetId);
  const latestVersion = versions[0];
  const records = latestVersion
    ? await store.listRecords(tenantId, datasetId, latestVersion.versionId, {limit: 5000})
    : [];

  if (records.length === 0) {
    if (dataset.verifiedAt) {
      await store.updateDatasetVerifiedAt(tenantId, datasetId, null);
    }
    return {
      verified: false,
      verifiedAt: null,
      qualityThreshold,
      criteria: {
        freshness: {met: false, detail: 'No records in dataset (freshness >= 80 required)'},
        provenance: {met: false, detail: 'No records in dataset (100% provenance required)'},
        licensing: {met: false, detail: 'No records in dataset (100% SPDX licensing required)'},
        governance: {met: false, detail: 'No records in dataset (100% approved records required)'},
        quality: {met: false, detail: `No records in dataset (average quality >= ${qualityThreshold} required)`},
      },
    };
  }

  const freshnessEval = await evaluateDatasetFreshness(store, tenantId, datasetId, {
    now: nowDate,
    force: options.forceFreshness ?? true,
    defaultStalenessDays: options.defaultStalenessDays,
  });
  const freshnessScore = freshnessEval.summary.score;
  const freshnessMet = freshnessScore >= 80;

  let missingProvenanceCount = 0;
  let unknownLicenseCount = 0;
  let nonApprovedCount = 0;
  let pendingCount = 0;
  let flaggedCount = 0;
  let rejectedCount = 0;
  let blockedCount = 0;
  let qualitySum = 0;

  for (const r of records) {
    if (!hasRecordProvenance(r)) {
      missingProvenanceCount += 1;
    }
    if (!hasKnownLicense(r)) {
      unknownLicenseCount += 1;
    }
    if (
      r.validationStatus !== 'approved' ||
      r.sourceMetadata?.isTrainingBlocked ||
      r.sourceMetadata?.governanceState === 'EXCLUDED'
    ) {
      nonApprovedCount += 1;
      if (r.validationStatus === 'pending_review') pendingCount += 1;
      else if (r.validationStatus === 'flagged') flaggedCount += 1;
      else if (r.validationStatus === 'rejected') rejectedCount += 1;
      if (r.sourceMetadata?.isTrainingBlocked || r.sourceMetadata?.governanceState === 'EXCLUDED') {
        blockedCount += 1;
      }
    }
    qualitySum += Number(r.qualityScores?.overallScore ?? 0);
  }

  const provenanceMet = missingProvenanceCount === 0;
  const licensingMet = unknownLicenseCount === 0;
  const governanceMet = nonApprovedCount === 0;
  const avgQuality = Math.round((qualitySum / records.length) * 10) / 10;
  const qualityMet = avgQuality >= qualityThreshold;

  const statusParts: string[] = [];
  if (pendingCount > 0) statusParts.push(`${pendingCount} pending_review`);
  if (flaggedCount > 0) statusParts.push(`${flaggedCount} flagged`);
  if (rejectedCount > 0) statusParts.push(`${rejectedCount} rejected`);
  if (blockedCount > 0) statusParts.push(`${blockedCount} governance-blocked`);

  const allMet = freshnessMet && provenanceMet && licensingMet && governanceMet && qualityMet;

  let verifiedAt: string | null = dataset.verifiedAt ?? null;
  if (allMet) {
    if (!verifiedAt) {
      verifiedAt = nowIso;
      await store.updateDatasetVerifiedAt(tenantId, datasetId, verifiedAt);
    }
  } else if (verifiedAt !== null) {
    verifiedAt = null;
    await store.updateDatasetVerifiedAt(tenantId, datasetId, null);
  }

  return {
    verified: allMet,
    verifiedAt,
    qualityThreshold,
    criteria: {
      freshness: {
        met: freshnessMet,
        detail: freshnessMet
          ? `Freshness score ${freshnessScore}/100 (>= 80 required)`
          : `Freshness score ${freshnessScore}/100 (< 80; ${freshnessEval.summary.staleCount} stale record${freshnessEval.summary.staleCount === 1 ? '' : 's'})`,
      },
      provenance: {
        met: provenanceMet,
        detail: provenanceMet
          ? `All ${records.length} records have sourceUrl, retrievedAt, and contentHash`
          : `${missingProvenanceCount} record${missingProvenanceCount === 1 ? '' : 's'} lack provenance`,
      },
      licensing: {
        met: licensingMet,
        detail: licensingMet
          ? `All ${records.length} records have verified SPDX licenses`
          : `License unknown on ${unknownLicenseCount} record${unknownLicenseCount === 1 ? '' : 's'}`,
      },
      governance: {
        met: governanceMet,
        detail: governanceMet
          ? `All ${records.length} records approved`
          : `${nonApprovedCount} record${nonApprovedCount === 1 ? '' : 's'} not approved${statusParts.length ? ` (${statusParts.join(', ')})` : ''}`,
      },
      quality: {
        met: qualityMet,
        detail: qualityMet
          ? `Average quality score ${avgQuality}/100 (>= ${qualityThreshold} required)`
          : `Average quality score ${avgQuality}/100 (< ${qualityThreshold} required)`,
      },
    },
  };
}
