/**
 * OriginZero Phase 10 — Unified Usage Metering Service.
 *
 * Keeps usage metering cleanly separated from payment execution.
 * Enforces idempotent event ingestion via `(tenant_id, idempotency_key)` so
 * duplicate webhooks, retries, or replayed workers never double-charge customers.
 */
import {CommercialStore, currentPeriodKey} from './commercialStore.ts';
import {
  CommercialError,
  type UsageAggregationRecord,
  type UsageCategory,
  type UsageEventInput,
  type UsageEventRecord,
  type UsageMeterRecord,
} from './types.ts';

export class MeteringService {
  readonly store: CommercialStore;

  constructor(store = new CommercialStore()) {
    this.store = store;
  }

  async listMeters(): Promise<UsageMeterRecord[]> {
    return this.store.listMeters();
  }

  /**
   * Record a single billable usage event idempotently.
   * Calculates rated estimated cost using either caller-supplied override,
   * plan pricing version, or the registered meter's default unit price.
   */
  async recordUsageEvent(input: UsageEventInput): Promise<{
    inserted: boolean;
    duplicate: boolean;
    event: UsageEventRecord;
  }> {
    if (!input.tenantId?.trim()) {
      throw new CommercialError('tenantId is required for usage metering.', 400, 'VALIDATION_ERROR');
    }
    if (!input.idempotencyKey?.trim()) {
      throw new CommercialError('idempotencyKey is required for usage metering.', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isFinite(input.quantity) || input.quantity < 0) {
      throw new CommercialError('quantity must be a non-negative finite number.', 400, 'VALIDATION_ERROR');
    }

    await this.store.ensureSeeded();
    const meterCode = input.meterCode || input.usageCategory;
    const meter = await this.store.getMeter(meterCode);
    const sub = await this.store.getOrCreateSubscription(input.tenantId);

    const unit = input.unit || meter?.unit || 'units';
    const unitPriceCents =
      input.unitPriceCents !== undefined
        ? Number(input.unitPriceCents)
        : Number(meter?.defaultUnitPriceCents ?? 0);
    const ratedCostCents = Number((input.quantity * unitPriceCents).toFixed(4));
    const occurredAt = input.occurredAt || new Date().toISOString();
    const periodKey = occurredAt.slice(0, 7);

    return this.store.insertUsageEventIdempotent({
      ...input,
      meterCode,
      unit,
      unitPriceCents,
      ratedCostCents,
      pricingVersion: input.pricingVersion || sub.pricingVersion || 'v1',
      periodKey,
      aggregationType: meter?.aggregationType ?? 'sum',
      occurredAt,
    });
  }

  async recordUsageBatch(events: UsageEventInput[]): Promise<{
    insertedCount: number;
    duplicateCount: number;
    events: UsageEventRecord[];
  }> {
    let insertedCount = 0;
    let duplicateCount = 0;
    const recorded: UsageEventRecord[] = [];
    for (const evt of events) {
      const res = await this.recordUsageEvent(evt);
      if (res.inserted) insertedCount += 1;
      if (res.duplicate) duplicateCount += 1;
      recorded.push(res.event);
    }
    return {insertedCount, duplicateCount, events: recorded};
  }

  /**
   * Produces unified usage summary & multi-dimensional breakdown (by category,
   * by project, by model provider, storage footprint, and daily historical trend)
   * combining Phase 10 metered aggregations with existing Model Intelligence tables.
   */
  async getUsageBreakdown(tenantId: string, periodKey = currentPeriodKey()): Promise<{
    periodKey: string;
    totals: {
      requests: number;
      tokens: number;
      storageBytes: number;
      estimatedUsageCostCents: number;
      eventsCount: number;
    };
    byCategory: Array<{
      category: UsageCategory | string;
      unit: string;
      totalQuantity: number;
      estimatedCostCents: number;
      eventCount: number;
    }>;
    byProject: Array<{
      projectId: string;
      totalQuantity: number;
      estimatedCostCents: number;
      eventCount: number;
    }>;
    byModelProvider: Array<{
      provider: string;
      callsCount: number;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      estimatedCostCents: number;
    }>;
    storage: {
      vaultBytes: number;
      vaultFilesCount: number;
    };
    historySeries: Array<{
      periodKey: string;
      estimatedCostCents: number;
      eventCount: number;
      totalQuantity: number;
    }>;
    recentEvents: UsageEventRecord[];
  }> {
    await this.store.ensureSeeded();
    const [allAggs, live, recentEvents, rawModelUsage] = await Promise.all([
      this.store.listUsageAggregations(tenantId),
      this.store.getLivePlatformConsumption(tenantId, periodKey),
      this.store.listUsageEvents(tenantId, {periodKey, limit: 40}),
      this.safeListModelProviderUsage(tenantId, periodKey),
    ]);

    const periodAggs = allAggs.filter((a) => a.periodKey === periodKey);

    const catMap = new Map<
      string,
      {category: string; unit: string; totalQuantity: number; estimatedCostCents: number; eventCount: number}
    >();
    const projMap = new Map<
      string,
      {projectId: string; totalQuantity: number; estimatedCostCents: number; eventCount: number}
    >();

    for (const a of periodAggs) {
      const cat = catMap.get(a.usageCategory) || {
        category: a.usageCategory,
        unit: a.unit,
        totalQuantity: 0,
        estimatedCostCents: 0,
        eventCount: 0,
      };
      cat.totalQuantity += a.totalQuantity;
      cat.estimatedCostCents += a.estimatedCostCents;
      cat.eventCount += a.eventCount;
      catMap.set(a.usageCategory, cat);

      const pKey = a.projectId || 'workspace_default';
      const pr = projMap.get(pKey) || {
        projectId: pKey,
        totalQuantity: 0,
        estimatedCostCents: 0,
        eventCount: 0,
      };
      pr.totalQuantity += a.totalQuantity;
      pr.estimatedCostCents += a.estimatedCostCents;
      pr.eventCount += a.eventCount;
      projMap.set(pKey, pr);
    }

    // Bridge retrieval & storage figures if not yet explicitly emitted as Phase 10 events
    if (live.retrievalRequestsCount > 0 && !catMap.has('web_retrieval')) {
      catMap.set('web_retrieval', {
        category: 'web_retrieval',
        unit: 'credits',
        totalQuantity: live.retrievalRequestsCount,
        estimatedCostCents: 0,
        eventCount: live.retrievalRequestsCount,
      });
    }
    if (live.vaultStorageBytes > 0 && !catMap.has('storage_bytes')) {
      catMap.set('storage_bytes', {
        category: 'storage_bytes',
        unit: 'bytes',
        totalQuantity: live.vaultStorageBytes,
        estimatedCostCents: 0,
        eventCount: live.vaultFilesCount,
      });
    }

    const histMap = new Map<
      string,
      {periodKey: string; estimatedCostCents: number; eventCount: number; totalQuantity: number}
    >();
    for (const a of allAggs) {
      const h = histMap.get(a.periodKey) || {
        periodKey: a.periodKey,
        estimatedCostCents: 0,
        eventCount: 0,
        totalQuantity: 0,
      };
      h.estimatedCostCents += a.estimatedCostCents;
      h.eventCount += a.eventCount;
      h.totalQuantity += a.totalQuantity;
      histMap.set(a.periodKey, h);
    }

    let eventsCount = 0;
    for (const c of catMap.values()) eventsCount += c.eventCount;

    return {
      periodKey,
      totals: {
        requests: live.meteredRequestsCount,
        tokens: live.meteredTokensCount,
        storageBytes: live.vaultStorageBytes,
        estimatedUsageCostCents: Math.round(live.meteredEstimatedSpendCents),
        eventsCount,
      },
      byCategory: Array.from(catMap.values()).map((c) => ({
        ...c,
        totalQuantity: Number(c.totalQuantity.toFixed(4)),
        estimatedCostCents: Number(c.estimatedCostCents.toFixed(2)),
      })),
      byProject: Array.from(projMap.values()).map((p) => ({
        ...p,
        totalQuantity: Number(p.totalQuantity.toFixed(4)),
        estimatedCostCents: Number(p.estimatedCostCents.toFixed(2)),
      })),
      byModelProvider: rawModelUsage,
      storage: {
        vaultBytes: live.vaultStorageBytes,
        vaultFilesCount: live.vaultFilesCount,
      },
      historySeries: Array.from(histMap.values()).sort((a, b) =>
        a.periodKey.localeCompare(b.periodKey)
      ),
      recentEvents,
    };
  }

  private async safeListModelProviderUsage(
    tenantId: string,
    periodKey: string
  ): Promise<
    Array<{
      provider: string;
      callsCount: number;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      estimatedCostCents: number;
    }>
  > {
    const providerMap = new Map<
      string,
      {provider: string; callsCount: number; inputTokens: number; outputTokens: number; estimatedCostCents: number}
    >();

    const upsert = (provider: string) => {
      const key = provider || 'unknown';
      let item = providerMap.get(key);
      if (!item) {
        item = {provider: key, callsCount: 0, inputTokens: 0, outputTokens: 0, estimatedCostCents: 0};
        providerMap.set(key, item);
      }
      return item;
    };

    try {
      const periodStartIso = `${periodKey}-01T00:00:00.000Z`;
      const rows = await this.store.queryAll(
        `SELECT provider,
                COUNT(*) as calls_count,
                COALESCE(SUM(input_tokens), 0) as input_tokens,
                COALESCE(SUM(output_tokens), 0) as output_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) as cost_usd
         FROM mi_model_usage
         WHERE tenant_id = ? AND created_at >= ?
         GROUP BY provider`,
        [tenantId, periodStartIso]
      );
      for (const r of rows) {
        const entry = upsert(String(r.provider || 'unknown'));
        entry.callsCount += Number(r.calls_count ?? 0);
        entry.inputTokens += Number(r.input_tokens ?? 0);
        entry.outputTokens += Number(r.output_tokens ?? 0);
        entry.estimatedCostCents += Number(r.cost_usd ?? 0) * 100;
      }
    } catch {}

    try {
      const aggRows = await this.store.queryAll(
        `SELECT provider_name, usage_category,
                COALESCE(SUM(total_quantity), 0) as qty,
                COALESCE(SUM(estimated_cost_cents), 0) as cost_cents,
                COALESCE(SUM(event_count), 0) as events
         FROM mi_usage_aggregations
         WHERE tenant_id = ? AND period_key = ? AND provider_name <> ''
         GROUP BY provider_name, usage_category`,
        [tenantId, periodKey]
      );
      for (const r of aggRows) {
        const provider = String(r.provider_name || '').trim();
        if (!provider) continue;
        const entry = upsert(provider);
        const cat = String(r.usage_category || '');
        const qty = Number(r.qty ?? 0);
        const costCents = Number(r.cost_cents ?? 0);
        const evts = Number(r.events ?? 0);
        entry.callsCount += evts;
        if (cat === 'tokens_input') entry.inputTokens += qty;
        else if (cat === 'tokens_output') entry.outputTokens += qty;
        entry.estimatedCostCents += costCents;
      }
    } catch {}

    return Array.from(providerMap.values()).map((p) => ({
      provider: p.provider,
      callsCount: p.callsCount,
      inputTokens: p.inputTokens,
      outputTokens: p.outputTokens,
      estimatedCostUsd: Number((p.estimatedCostCents / 100).toFixed(6)),
      estimatedCostCents: Number(p.estimatedCostCents.toFixed(2)),
    }));
  }
}
