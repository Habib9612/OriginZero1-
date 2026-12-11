import {useCallback, useEffect, useState} from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {RequestDetail, RequestListItem} from '@/src/components/dashboard/types';

interface RequestsSectionProps {
  selectedProjectId: string;
  inspectedRequestId: string | null;
  onInspectRequest: (requestId: string | null) => void;
}

export function RequestsSection({
  selectedProjectId,
  inspectedRequestId,
  onInspectRequest,
}: RequestsSectionProps) {
  const [items, setItems] = useState<RequestListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [layerFilter, setLayerFilter] = useState('all');
  const [cacheFilter, setCacheFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (selectedProjectId) qs.set('projectId', selectedProjectId);
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (layerFilter !== 'all') qs.set('layer', layerFilter);
      if (cacheFilter !== 'all') qs.set('cacheStatus', cacheFilter);

      const res = await apiRequest<{items: RequestListItem[]; total: number}>(
        `/api/requests?${qs.toString()}`
      );
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [offset, selectedProjectId, search, statusFilter, layerFilter, cacheFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    setOffset(0);
  }, [selectedProjectId, search, statusFilter, layerFilter, cacheFilter]);

  useEffect(() => {
    if (!inspectedRequestId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    apiRequest<{request: RequestDetail}>(
      `/api/requests/${encodeURIComponent(inspectedRequestId)}`
    )
      .then((res) => setDetail(res.request))
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  }, [inspectedRequestId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Request Explorer
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Inspect every recorded retrieval request, policy, layer decision, timing trace, and extracted payload.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRequests()}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#6B7280]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search URL, hostname, requestId..."
            className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-2 pr-3 pl-8 text-xs text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
        >
          <option value="all">Status: All</option>
          <option value="success">Success</option>
          <option value="failed">Failed</option>
          <option value="access_restricted">Access Restricted</option>
          <option value="rate_limited">Rate Limited</option>
        </select>
        <select
          aria-label="Filter by layer"
          value={layerFilter}
          onChange={(e) => setLayerFilter(e.target.value)}
          className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
        >
          <option value="all">Layer: All</option>
          <option value="ghost_cache">ghost_cache</option>
          <option value="ghost_revalidated">ghost_revalidated</option>
          <option value="lite_feed">lite_feed</option>
          <option value="lite_http">lite_http</option>
          <option value="edge_feed_upgrade">edge_feed_upgrade</option>
          <option value="live_browser">live_browser</option>
        </select>
        <select
          aria-label="Filter by cache status"
          value={cacheFilter}
          onChange={(e) => setCacheFilter(e.target.value)}
          className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
        >
          <option value="all">Cache: All</option>
          <option value="HIT">HIT</option>
          <option value="REVALIDATED_304">REVALIDATED_304</option>
          <option value="MISS">MISS</option>
          <option value="BYPASS">BYPASS</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
              <tr>
                <th className="pb-3 pr-4 font-medium">Request ID</th>
                <th className="pb-3 pr-4 font-medium">Target URL</th>
                <th className="pb-3 pr-4 font-medium">Layer</th>
                <th className="pb-3 pr-4 font-medium">Cache</th>
                <th className="pb-3 pr-4 font-medium">HTTP / Result</th>
                <th className="pb-3 pr-4 font-medium">Latency</th>
                <th className="pb-3 pr-4 font-medium">Score</th>
                <th className="pb-3 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {items.map((r) => (
                <tr
                  key={r.requestId}
                  onClick={() => onInspectRequest(r.requestId)}
                  className={cn(
                    'cursor-pointer transition-colors hover:bg-[#F7F7F7]',
                    inspectedRequestId === r.requestId && 'bg-[#F7F7F7]'
                  )}
                >
                  <td className="py-3 pr-4 font-medium">{r.requestId}</td>
                  <td className="max-w-[230px] truncate py-3 pr-4 text-[#6B7280]">{r.url}</td>
                  <td className="py-3 pr-4">{r.layer}</td>
                  <td className="py-3 pr-4 text-[#6B7280]">{r.cacheStatus}</td>
                  <td className="py-3 pr-4">
                    <span className={r.failed ? 'font-semibold text-[#111111]' : 'text-[#6B7280]'}>
                      {r.httpStatus ?? '—'} · {r.resultStatus}
                    </span>
                  </td>
                  <td className="py-3 pr-4 tabular-nums">{r.latencyMs} ms</td>
                  <td className="py-3 pr-4 tabular-nums">{r.qualityScore}/100</td>
                  <td className="py-3 text-right tabular-nums text-[#6B7280]">
                    {new Date(r.timestamp).toLocaleString()}
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#6B7280]">
                    No requests recorded for these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="mt-4 flex items-center justify-between border-t border-[#EAEAEA] pt-4 font-mono text-xs text-[#6B7280]">
          <span>
            Showing {total === 0 ? 0 : offset + 1}–{Math.min(total, offset + items.length)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#EAEAEA] px-2.5 py-1 text-[#111111] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="size-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={offset + limit >= total}
              onClick={() => setOffset(offset + limit)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#EAEAEA] px-2.5 py-1 text-[#111111] disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Request Detail Drawer */}
      {inspectedRequestId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#111111]/25 backdrop-blur-[1px]">
          <div className="h-full w-full max-w-2xl overflow-y-auto border-l border-[#EAEAEA] bg-[#FFFFFF] p-6 sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-[#EAEAEA] pb-4">
              <div>
                <p className="font-mono text-[11px] uppercase text-[#6B7280]">Request Detail</p>
                <h3 className="mt-1 font-mono text-base font-semibold text-[#111111]">
                  {inspectedRequestId}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close request inspector"
                onClick={() => onInspectRequest(null)}
                className="rounded-lg border border-[#EAEAEA] p-1.5 text-[#6B7280] hover:text-[#111111] cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-12 text-center font-mono text-xs text-[#6B7280]">
                Loading recorded trace...
              </div>
            ) : detail ? (
              <div className="mt-6 space-y-6">
                <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs">
                  <div className="text-[#6B7280]">Target URL</div>
                  <div className="mt-1 break-all font-medium text-[#111111]">{detail.url}</div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#6B7280]">
                    <span>Trace: {detail.traceId}</span>
                    <span>Policy: {detail.policy || 'balanced'}</span>
                    <span>Timestamp: {new Date(detail.timestamp).toLocaleString()}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-[#EAEAEA] p-3">
                    <div className="text-[#6B7280]">Status</div>
                    <div className="mt-1 font-semibold text-[#111111]">
                      {detail.httpStatus ?? '—'} · {detail.resultStatus}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#EAEAEA] p-3">
                    <div className="text-[#6B7280]">Layer</div>
                    <div className="mt-1 font-semibold text-[#111111]">{detail.layer}</div>
                  </div>
                  <div className="rounded-xl border border-[#EAEAEA] p-3">
                    <div className="text-[#6B7280]">Latency</div>
                    <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                      {detail.latencyMs} ms
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#EAEAEA] p-3">
                    <div className="text-[#6B7280]">Quality / Cost</div>
                    <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                      {detail.qualityScore}/100 · {detail.costUnits}u
                    </div>
                  </div>
                </div>

                {(detail.errorCode || detail.errorMessage) && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#111111]/30 bg-[#F7F7F7] p-4 font-mono text-xs text-[#111111]">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <div>
                      <div className="font-semibold">{detail.errorCode || 'RETRIEVAL_ERROR'}</div>
                      <p className="mt-1 text-[#6B7280]">{detail.errorMessage}</p>
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="font-mono text-xs font-semibold uppercase text-[#6B7280]">
                    Recorded Decision Trace
                  </h4>
                  {detail.steps.length > 0 ? (
                    <div className="mt-2.5 space-y-2">
                      {detail.steps.map((s, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5 font-mono text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#111111]">{s.stage}</span>
                            <span className="tabular-nums text-[#6B7280]">
                              {s.outcome} · {s.durationMs} ms
                            </span>
                          </div>
                          <p className="mt-1 text-[#6B7280]">{s.detail}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 font-mono text-xs text-[#6B7280]">
                      Detailed stage breakdown was not captured for this legacy record.
                    </p>
                  )}
                </div>

                {detail.decision?.reason && (
                  <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs">
                    <div className="font-semibold text-[#111111]">Routing Reason</div>
                    <p className="mt-1 text-[#6B7280]">{detail.decision.reason}</p>
                  </div>
                )}

                {detail.markdownPreview && (
                  <div>
                    <h4 className="font-mono text-xs font-semibold uppercase text-[#6B7280]">
                      Extracted Output Preview
                    </h4>
                    <pre className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#111111]">
                      {detail.markdownPreview}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center font-mono text-xs text-[#6B7280]">
                Request details could not be loaded.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
