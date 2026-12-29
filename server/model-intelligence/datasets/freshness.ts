/**
 * OriginZero Model Intelligence — Phase 12 Dataset Freshness Score Engine.
 */
import type {DatasetStore} from './datasetStore.ts';
import {
  DatasetError,
  type DatasetFreshnessSummary,
  type DatasetRecordRecord,
} from './types.ts';

const ONE_HOUR_MS = 3_600_000;

export function isDatasetFreshnessEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_DATASET_FRESHNESS?.trim().toLowerCase() === 'true';
}

export function getDefaultStalenessDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.ORIGINZERO_STALENESS_DEFAULT_DAYS ?? 90);
  return Number.isFinite(raw) && raw > 0 ? raw : 90;
}

export interface FreshnessEvaluationResult {
  summary: DatasetFreshnessSummary;
  staleRecordIds: Set<string>;
  staleReasonByRecordId: Map<string, string>;
  staleSinceByRecordId: Map<string, string>;
  cached: boolean;
}

export async function evaluateDatasetFreshness(
  store: DatasetStore,
  tenantId: string,
  datasetId: string,
  options: {
    versionId?: string;
    now?: Date;
    force?: boolean;
    defaultStalenessDays?: number;
  } = {}
): Promise<FreshnessEvaluationResult> {
  const dataset = await store.getDatasetById(tenantId, datasetId);
  if (!dataset) {
    throw new DatasetError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
  }

  const nowDate = options.now ?? new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const defaultDays = options.defaultStalenessDays ?? getDefaultStalenessDays();
  const defaultLimitMs = defaultDays * 86_400_000;

  const versions = await store.listVersions(tenantId, datasetId);
  const targetVersion = options.versionId
    ? versions.find((v) => v.versionId === options.versionId)
    : versions[0];

  const records: DatasetRecordRecord[] = targetVersion
    ? await store.listRecords(tenantId, datasetId, targetVersion.versionId, {limit: 5000})
    : [];

  // 1-hour cache check unless forced or version-scoped
  const cachedTimestamp = dataset.freshnessComputedAt;
  const cachedAgeMs = cachedTimestamp ? nowMs - Date.parse(cachedTimestamp) : Infinity;
  const isCacheValid =
    !options.force &&
    !options.versionId &&
    dataset.freshnessScore !== null &&
    dataset.freshnessScore !== undefined &&
    Number.isFinite(cachedAgeMs) &&
    cachedAgeMs >= 0 &&
    cachedAgeMs < ONE_HOUR_MS;

  const urls = Array.from(
    new Set(
      records
        .map((r) => r.sourceUrl || r.sourceMetadata?.sourceUrl || null)
        .filter((u): u is string => Boolean(u && u.trim()))
    )
  );

  const [deltaByUrl, cadenceByUrl] = await Promise.all([
    store.getLatestFactDeltaByUrls(tenantId, urls),
    store.getWatchCadenceSecondsByUrls(tenantId, urls),
  ]);

  let staleCount = 0;
  let oldestRecordAge: number | null = null;
  let oldestStaleSince: string | null = null;
  const staleRecordIds = new Set<string>();
  const staleReasonByRecordId = new Map<string, string>();
  const staleSinceByRecordId = new Map<string, string>();

  for (const r of records) {
    const recTimeStr = r.retrievedAt ?? r.sourceMetadata?.retrievedAt ?? r.createdAt;
    const recTimeMs = Date.parse(recTimeStr);
    const ageMs = Number.isFinite(recTimeMs) ? Math.max(0, nowMs - recTimeMs) : 0;
    const ageSec = Math.round(ageMs / 1000);
    if (oldestRecordAge === null || ageSec > oldestRecordAge) {
      oldestRecordAge = ageSec;
    }

    const url = r.sourceUrl || r.sourceMetadata?.sourceUrl || null;
    const latestDeltaIso = url ? deltaByUrl.get(url) ?? null : null;
    const latestDeltaMs = latestDeltaIso ? Date.parse(latestDeltaIso) : NaN;
    const cadenceSeconds = url ? cadenceByUrl.get(url) ?? null : null;

    let isStale = false;
    let reason = '';
    let staleSince: string | null = null;

    // Rule (a): marked stale by fact delta OR newer fact delta exists after retrievedAt
    if (r.staleAt) {
      isStale = true;
      staleSince = r.staleAt;
      reason = 'Newer fact-delta detected for source URL';
    } else if (
      latestDeltaIso &&
      Number.isFinite(latestDeltaMs) &&
      Number.isFinite(recTimeMs) &&
      latestDeltaMs > recTimeMs
    ) {
      isStale = true;
      staleSince = latestDeltaIso;
      reason = 'Fact-delta newer than record retrieval timestamp';
    } else if (cadenceSeconds !== null && cadenceSeconds > 0 && Number.isFinite(recTimeMs)) {
      // Rule (b): known update cadence -> stale strictly when age > 2 * cadence
      const cadenceLimitMs = 2 * cadenceSeconds * 1000;
      if (ageMs > cadenceLimitMs) {
        isStale = true;
        staleSince = new Date(recTimeMs + cadenceLimitMs).toISOString();
        reason = `Exceeded 2x watch cadence (${cadenceSeconds}s)`;
      }
    } else if (Number.isFinite(recTimeMs) && ageMs > defaultLimitMs) {
      // Rule (c): no cadence known -> older than default staleness threshold (default 90d)
      isStale = true;
      staleSince = new Date(recTimeMs + defaultLimitMs).toISOString();
      reason = `Older than ${defaultDays} day default staleness window`;
    }

    if (isStale) {
      staleCount += 1;
      staleRecordIds.add(r.recordId);
      staleReasonByRecordId.set(r.recordId, reason);
      if (staleSince) {
        staleSinceByRecordId.set(r.recordId, staleSince);
        if (!oldestStaleSince || staleSince < oldestStaleSince) {
          oldestStaleSince = staleSince;
        }
      }
    }
  }

  const totalCount = records.length;
  const freshCount = Math.max(0, totalCount - staleCount);
  const computedScore = totalCount === 0 ? 0 : Math.round(100 * (freshCount / totalCount));

  if (isCacheValid) {
    return {
      summary: {
        score: Number(dataset.freshnessScore),
        staleCount,
        totalCount,
        oldestRecordAge,
        oldestStaleSince,
        lastComputedAt: String(cachedTimestamp),
      },
      staleRecordIds,
      staleReasonByRecordId,
      staleSinceByRecordId,
      cached: true,
    };
  }

  if (!options.versionId) {
    await store.updateDatasetFreshness(tenantId, datasetId, computedScore, nowIso);
  }

  return {
    summary: {
      score: computedScore,
      staleCount,
      totalCount,
      oldestRecordAge,
      oldestStaleSince,
      lastComputedAt: nowIso,
    },
    staleRecordIds,
    staleReasonByRecordId,
    staleSinceByRecordId,
    cached: false,
  };
}

export async function computeDatasetFreshness(
  store: DatasetStore,
  tenantId: string,
  datasetId: string,
  options: {
    versionId?: string;
    now?: Date;
    force?: boolean;
    defaultStalenessDays?: number;
  } = {}
): Promise<DatasetFreshnessSummary> {
  const res = await evaluateDatasetFreshness(store, tenantId, datasetId, options);
  return res.summary;
}
