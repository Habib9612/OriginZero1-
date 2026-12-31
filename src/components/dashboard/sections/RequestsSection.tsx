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
import { TierBadge } from '@/src/components/shared/tier-badge';
import {
  DataTable,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
  Timeline,
} from '@/src/components/shared/page';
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

  useEffect(() => {
    if (!inspectedRequestId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onInspectRequest(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedRequestId, onInspectRequest]);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('requestId', {
        header: 'Request ID',
        cell: (info) => <span className="font-medium text-foreground">{info.getValue()}</span>,
      }),
      columnHelper.accessor('url', {
        header: 'Target URL',
        cell: (info) => (
          <div className="max-w-[200px] truncate text-muted-foreground" title={info.getValue()}>
            {info.getValue()}
          </div>
        ),
      }),
      columnHelper.accessor(
        (row) => (row.projectId ? projectMap.get(row.projectId) || row.projectId : 'Workspace'),
        {
          id: 'project',
          header: 'Project',
          cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
        }
      ),
      columnHelper.accessor('layer', {
        header: 'Layer',
        cell: (info) => <TierBadge label={info.getValue()} />,
      }),
      columnHelper.accessor('cacheStatus', {
        header: 'Cache',
        cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
      }),
      columnHelper.accessor('resultStatus', {
        header: 'HTTP / Result',
        cell: (info) => {
          const r = info.row.original;
          return (
            <span
              className={cn(
                'inline-flex items-center rounded-none px-1.5 py-0.5 text-[11px] font-medium',
                r.failed ? 'bg-red-50 text-red-700 font-semibold' : 'bg-emerald-50 text-emerald-700'
              )}
            >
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
              className={cn(
                'max-w-[140px] truncate block',
                r.errorCode ? 'text-red-700 font-medium' : 'text-muted-foreground'
              )}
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
        cell: (info) => <span className="tabular-nums">Quality: {info.getValue()}/100</span>,
      }),
      columnHelper.accessor('timestamp', {
        header: () => <div className="text-right">Timestamp</div>,
        cell: (info) => (
          <div className="text-right tabular-nums text-muted-foreground">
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
      <PageHero
        compact
        variant="violet"
        eyebrow="Web Intelligence"
        title="Request Explorer"
        subline="Inspect every recorded retrieval request, project attribution, layer decision, timing trace, error payload, and extracted output."
        actions={
          <button
            type="button"
            onClick={() => void loadRequests()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          variant="lime"
          label="Total Matching"
          value={total.toLocaleString()}
          tickerValue={total}
          detail="Filtered request log window"
        />
        <StatCard
          label="Loaded Page"
          value={String(items.length)}
          tickerValue={items.length}
          detail={`Offset ${offset} · Limit ${limit}`}
        />
        <StatCard
          label="Failed in Page"
          value={String(items.filter((i) => i.failed).length)}
          tickerValue={items.filter((i) => i.failed).length}
          detail="Errors or restricted targets"
        />
        <StatCard
          label="Avg Latency (Page)"
          value={items.length > 0 ? `${Math.round(items.reduce((a, b) => a + b.latencyMs, 0) / items.length)} ms` : '—'}
          detail="Across currently visible rows"
        />
      </div>

      {/* Filters */}
      <SectionBand compact surface="stone" className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search URL, hostname, requestId..."
            className="min-h-[40px] w-full rounded-none border border-border bg-card py-2 pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
          />
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[40px] rounded-none border border-border bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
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
          className="min-h-[40px] rounded-none border border-border bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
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
          className="min-h-[40px] rounded-none border border-border bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
        >
          <option value="all">Cache: All</option>
          <option value="HIT">HIT</option>
          <option value="REVALIDATED_304">REVALIDATED_304</option>
          <option value="MISS">MISS</option>
          <option value="BYPASS">BYPASS</option>
        </select>
        </div>
      </SectionBand>

      {error && (
        <div className="rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* DataTable with pagination footer */}
      <DataTable
        eyebrow="Request Log"
        title="Recorded Retrievals"
        count={total}
        footer={
          <>
            <span className="font-mono text-xs tabular-nums">
              Showing {total === 0 ? 0 : offset + 1}–{Math.min(total, offset + items.length)} of{' '}
              {total}
            </span>
            <div className="flex items-center gap-2 font-mono text-xs">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-none border border-oz-line bg-oz-white px-3 py-1 text-foreground hover:bg-oz-stone disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="size-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={offset + limit >= total}
                onClick={() => setOffset(offset + limit)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-none border border-oz-line bg-oz-white px-3 py-1 text-foreground hover:bg-oz-stone disabled:opacity-40 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </>
        }
      >
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-oz-line bg-oz-mist/40 text-[10px] text-oz-muted uppercase tracking-[0.08em]">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th key={header.id} className="px-4 py-2.5 font-medium whitespace-nowrap">
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-oz-line text-foreground">
            {table.getRowModel().rows.map((row) => {
              const r = row.original;
              return (
                <tr
                  key={r.requestId}
                  onClick={() => onInspectRequest(r.requestId)}
                  className={cn(
                    'cursor-pointer transition-colors hover:bg-oz-stone/40',
                    inspectedRequestId === r.requestId && 'bg-oz-stone/70'
                  )}
                >
                  {row.getAllCells().map((cell) => (
                    <td key={cell.id} className="px-4 py-2.5 whitespace-nowrap">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              );
            })}
            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="p-6">
                  <EmptyState
                    icon={Search}
                    title="No requests yet"
                    description="Try the Playground to read your first page, or adjust your active filters."
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DataTable>

      {/* Request Detail Drawer */}
      {inspectedRequestId && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-oz-ink/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onInspectRequest(null);
            }
          }}
        >
          <div className="h-full w-full max-w-2xl overflow-y-auto border-l border-oz-ink bg-oz-white p-6 sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <p className="font-mono text-[11px] uppercase text-oz-indigo">Request Detail</p>
                <h3 id="request-detail-title" className="mt-1 font-mono text-base font-semibold text-foreground">
                  {inspectedRequestId}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close request inspector"
                onClick={() => onInspectRequest(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-none border border-border text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-12 text-center font-mono text-xs text-muted-foreground">
                Loading recorded trace...
              </div>
            ) : detail ? (
              <div className="mt-6 space-y-6">
                <div className="rounded-none bg-secondary/75 p-4 font-mono text-xs">
                  <div className="text-muted-foreground">Target URL</div>
                  <div className="mt-1 break-all font-medium text-foreground">{detail.url}</div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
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

                <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border rounded-none border border-border bg-card font-mono text-xs sm:grid-cols-4">
                  <div className="p-3">
                    <div className="text-muted-foreground">Status</div>
                    <div
                      className={cn(
                        'mt-1 font-semibold',
                        detail.failed ? 'text-red-700' : 'text-emerald-700'
                      )}
                    >
                      {detail.httpStatus ?? '—'} · {detail.resultStatus}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-muted-foreground">Layer</div>
                    <div className="mt-1.5">
                      <TierBadge label={detail.layer} />
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-muted-foreground">Latency</div>
                    <div className="mt-1 font-semibold tabular-nums text-foreground">
                      {detail.latencyMs} ms
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-muted-foreground">Quality / Cost</div>
                    <div className="mt-1 font-semibold tabular-nums text-foreground">
                      {detail.qualityScore}/100 · {detail.costUnits}u
                    </div>
                  </div>
                </div>

                {(detail.errorCode || detail.errorMessage) && (
                  <div className="flex items-start gap-2.5 rounded-none border border-red-200 bg-red-50/80 p-4 font-mono text-xs text-red-900">
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
                    <div>
                      <div className="font-semibold">
                        {detail.errorCode || 'RETRIEVAL_ERROR'}
                      </div>
                      <p className="mt-1 text-red-800/80">{detail.errorMessage}</p>
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="font-mono text-xs font-semibold uppercase text-muted-foreground">
                    Recorded Decision Trace
                  </h4>
                  {detail.steps.length > 0 ? (
                    <div className="mt-2.5 rounded-none border border-oz-line bg-oz-white p-4">
                      <Timeline
                        compact
                        items={detail.steps.map((s, idx) => ({
                          id: `${s.stage}-${idx}`,
                          tone: s.outcome === 'hit' ? 'lime' : s.outcome === 'error' ? 'danger' : 'indigo',
                          title: s.stage,
                          timestamp: `${s.outcome} · ${s.durationMs} ms`,
                          description: s.detail,
                        }))}
                      />
                    </div>
                  ) : (
                    <p className="mt-2 font-mono text-xs text-muted-foreground">
                      Detailed stage breakdown was not captured for this legacy record.
                    </p>
                  )}
                </div>

                {detail.decision?.reason && (
                  <div className="rounded-none bg-secondary/75 p-4 font-mono text-xs">
                    <div className="font-semibold text-foreground">Routing Reason</div>
                    <p className="mt-1 text-muted-foreground">{detail.decision.reason}</p>
                  </div>
                )}

                {detail.markdownPreview && (
                  <div>
                    <h4 className="font-mono text-xs font-semibold uppercase text-muted-foreground">
                      Extracted Output Preview
                    </h4>
                    <pre className="mt-2 max-h-72 overflow-y-auto rounded-none border border-oz-white/15 bg-oz-ink p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-100">
                      {detail.markdownPreview}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center font-mono text-xs text-muted-foreground">
                Request details could not be loaded.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
