import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type {
  ProjectSummary,
  RequestDetail,
  RequestListItem,
} from '@/src/components/dashboard/types';

interface RequestsSectionProps {
  projects?: ProjectSummary[];
  selectedProjectId: string;
  inspectedRequestId: string | null;
  onInspectRequest: (requestId: string | null) => void;
}

const features = tableFeatures({});
const columnHelper = createColumnHelper<typeof features, RequestListItem>();

export function RequestsSection({
  projects = [],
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

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p.name])),
    [projects]
  );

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

      const res = await apiRequest<{ items: RequestListItem[]; total: number }>(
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
    apiRequest<{ request: RequestDetail }>(
      `/api/requests/${encodeURIComponent(inspectedRequestId)}`
    )
      .then((res) => setDetail(res.request))
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  }, [inspectedRequestId]);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('requestId', {
        header: 'Request ID',
        cell: (info) => <span className="font-medium text-[#111111]">{info.getValue()}</span>,
      }),
      columnHelper.accessor('url', {
        header: 'Target URL',
        cell: (info) => (
          <div className="max-w-[200px] truncate text-[#6B7280]" title={info.getValue()}>
            {info.getValue()}
          </div>
        ),
      }),
      columnHelper.accessor(
        (row) => (row.projectId ? projectMap.get(row.projectId) || row.projectId : 'Workspace'),
        {
          id: 'project',
          header: 'Project',
          cell: (info) => <span className="text-[#6B7280]">{info.getValue()}</span>,
        }
      ),
      columnHelper.accessor('layer', {
        header: 'Layer',
        cell: (info) => <span>{info.getValue()}</span>,
      }),
      columnHelper.accessor('cacheStatus', {
        header: 'Cache',
        cell: (info) => <span className="text-[#6B7280]">{info.getValue()}</span>,
      }),
      columnHelper.accessor('resultStatus', {
        header: 'HTTP / Result',
        cell: (info) => {
          const r = info.row.original;
          return (
            <span className={r.failed ? 'font-semibold text-[#111111]' : 'text-[#6B7280]'}>
              {r.httpStatus ?? '—'} · {r.resultStatus}
            </span>
          );
        },
      }),
      columnHelper.accessor('errorCode', {
        header: 'Error',
        cell: (info) => {
          const r = info.row.original;
          const label = r.errorCode || r.errorMessage;
          return (
            <span
              className="max-w-[140px] truncate block text-[#6B7280]"
              title={label || undefined}
            >
              {r.errorCode || '—'}
            </span>
          );
        },
      }),
      columnHelper.accessor('latencyMs', {
        header: 'Latency',
        cell: (info) => <span className="tabular-nums">{info.getValue()} ms</span>,
      }),
      columnHelper.accessor('qualityScore', {
        header: 'Quality',
        cell: (info) => <span className="tabular-nums">{info.getValue()}/100</span>,
      }),
      columnHelper.accessor('timestamp', {
        header: () => <div className="text-right">Timestamp</div>,
        cell: (info) => (
          <div className="text-right tabular-nums text-[#6B7280]">
            {new Date(info.getValue()).toLocaleString()}
          </div>
        ),
      }),
    ]),
    [projectMap]
  );

  const table = useTable({
    features,
    data: items,
    columns,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Request Explorer
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Inspect every recorded retrieval request, project attribution, layer decision, timing trace, error payload, and extracted output.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRequests()}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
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
            className="min-h-[40px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-2 pr-3 pl-8 text-xs text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[40px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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
          className="min-h-[40px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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
          className="min-h-[40px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th key={header.id} className="pb-3 pr-4 last:pr-0 font-medium whitespace-nowrap">
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {table.getRowModel().rows.map((row) => {
                const r = row.original;
                return (
                  <tr
                    key={r.requestId}
                    onClick={() => onInspectRequest(r.requestId)}
                    className={cn(
                      'cursor-pointer transition-colors hover:bg-[#F7F7F7]',
                      inspectedRequestId === r.requestId && 'bg-[#F7F7F7]'
                    )}
                  >
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="py-3 pr-4 last:pr-0 whitespace-nowrap">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="py-10 text-center text-[#6B7280]">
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
            Showing {total === 0 ? 0 : offset + 1}–{Math.min(total, offset + items.length)} of{' '}
            {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#EAEAEA] px-3 py-1 text-[#111111] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="size-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={offset + limit >= total}
              onClick={() => setOffset(offset + limit)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#EAEAEA] px-3 py-1 text-[#111111] disabled:opacity-40 cursor-pointer"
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
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#EAEAEA] p-1.5 text-[#6B7280] hover:text-[#111111] cursor-pointer"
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
                    <span>
                      Project:{' '}
                      {detail.projectId
                        ? projectMap.get(detail.projectId) || detail.projectId
                        : 'Workspace'}
                    </span>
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
                      <div className="font-semibold">
                        {detail.errorCode || 'RETRIEVAL_ERROR'}
                      </div>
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
