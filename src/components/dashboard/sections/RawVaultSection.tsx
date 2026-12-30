import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Copy,
  Download,
  FileArchive,
  FileText,
  History,
  Lock,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiDownload, apiRequest, apiUpload } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

type VaultArtifactStatus = 'active' | 'archived' | 'deleted';

interface VaultArtifactDto {
  artifactId: string;
  tenantId: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string | null;
  originalFilename: string;
  sanitizedFilename: string;
  fileExtension: string;
  fileCategory: string;
  mimeType: string;
  declaredMimeType: string | null;
  byteSize: number;
  latestVersionNumber: number;
  latestVersionId: string;
  latestSha256: string;
  processingStatus: 'not_processed';
  status: VaultArtifactStatus;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

interface VaultArtifactVersionDto {
  versionId: string;
  artifactId: string;
  versionNumber: number;
  sha256: string;
  originalFilename: string;
  byteSize: number;
  mimeType: string;
  storageDriver: string;
  storageKey: string;
  deduplicated: boolean;
  sourceType: string;
  sourceId: string | null;
  createdAt: string;
}

interface VaultCapabilitiesDto {
  storageDriver: string;
  maxUploadBytes: number;
  maxZipEntries: number;
  maxZipUncompressedBytes: number;
  maxZipCompressionRatio: number;
  supportedExtensions: string[];
}

interface VaultUploadResponse {
  artifact: VaultArtifactDto;
  version: VaultArtifactVersionDto;
  deduplicated: boolean;
  newVersionCreated: boolean;
  physicalBlobCreated: boolean;
  jobId?: string;
  status?: string;
}

type IngestionJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

interface IngestionJobDto {
  id: string;
  tenantId: string;
  fileId: string;
  status: IngestionJobStatus;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

interface IngestionJobsResponse {
  enabled: boolean;
  jobs: IngestionJobDto[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CATEGORY_OPTIONS = [
  { value: '', label: 'All formats' },
  { value: 'document', label: 'Documents (PDF / DOCX)' },
  { value: 'spreadsheet', label: 'Spreadsheets (XLSX / CSV)' },
  { value: 'presentation', label: 'Presentations (PPTX)' },
  { value: 'text', label: 'Text & Markdown' },
  { value: 'data', label: 'Structured (JSON / XML)' },
  { value: 'markup', label: 'Markup (HTML)' },
  { value: 'image', label: 'Images' },
];

export function RawVaultSection({ selectedProjectId }: { selectedProjectId: string }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [capabilities, setCapabilities] = useState<VaultCapabilitiesDto | null>(null);
  const [artifacts, setArtifacts] = useState<VaultArtifactDto[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');

  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sourceTypeInput, setSourceTypeInput] = useState('upload');
  const [sourceIdInput, setSourceIdInput] = useState('');
  const [uploadNotice, setUploadNotice] = useState<{
    kind: 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);

  const [selectedArtifact, setSelectedArtifact] = useState<VaultArtifactDto | null>(null);
  const [versions, setVersions] = useState<VaultArtifactVersionDto[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [copiedSha, setCopiedSha] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    artifactId: string;
    mode: 'archive' | 'delete';
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const [jobsEnabled, setJobsEnabled] = useState(false);
  const [jobs, setJobs] = useState<IngestionJobDto[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);

  const loadCapabilities = useCallback(async () => {
    try {
      const caps = await apiRequest<VaultCapabilitiesDto>('/api/model-intelligence/vault/capabilities');
      setCapabilities(caps);
    } catch {
      // Non-fatal: artifact list will surface auth/API errors if present
    }
  }, []);

  const loadArtifacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedProjectId) params.set('projectId', selectedProjectId);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      if (categoryFilter) params.set('category', categoryFilter);
      params.set('status', statusFilter);
      params.set('limit', '100');

      const res = await apiRequest<{ items: VaultArtifactDto[]; total: number }>(
        `/api/model-intelligence/vault/artifacts?${params.toString()}`
      );
      setArtifacts(res.items || []);
      setTotalCount(res.total || 0);

      setSelectedArtifact((prev) => {
        if (!prev) return null;
        return (res.items || []).find((item) => item.artifactId === prev.artifactId) ?? prev;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Raw Vault artifacts.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, searchQuery, categoryFilter, statusFilter]);

  const loadJobs = useCallback(async (silent = false) => {
    if (!silent) setJobsLoading(true);
    try {
      const res = await apiRequest<IngestionJobsResponse>(
        '/api/model-intelligence/ingestion/jobs?limit=25'
      );
      setJobsEnabled(Boolean(res.enabled));
      setJobs(Array.isArray(res.jobs) ? res.jobs : []);
    } catch {
      // Non-fatal if async ingestion jobs route is unavailable
    } finally {
      if (!silent) setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCapabilities();
    void loadJobs();
  }, [loadCapabilities, loadJobs]);

  useEffect(() => {
    void loadArtifacts();
  }, [loadArtifacts]);

  const hasActiveJobs = jobs.some(
    (job) => job.status === 'queued' || job.status === 'processing'
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadJobs(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  const loadVersionHistory = useCallback(async (artifact: VaultArtifactDto) => {
    setSelectedArtifact(artifact);
    setPendingAction(null);
    setVersionsLoading(true);
    try {
      const res = await apiRequest<{
        artifactId: string;
        latestVersionNumber: number;
        versions: VaultArtifactVersionDto[];
      }>(`/api/model-intelligence/vault/artifacts/${encodeURIComponent(artifact.artifactId)}/versions`);
      setVersions(res.versions || []);
    } catch (err) {
      setVersions([]);
      setError(err instanceof Error ? err.message : 'Failed to load version history.');
    } finally {
      setVersionsLoading(false);
    }
  }, []);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setUploading(true);
    setUploadNotice(null);

    try {
      const form = new FormData();
      if (selectedProjectId) form.append('projectId', selectedProjectId);
      if (sourceTypeInput.trim()) form.append('sourceType', sourceTypeInput.trim());
      if (sourceIdInput.trim()) form.append('sourceId', sourceIdInput.trim());
      form.append('file', file, file.name);

      const res = await apiUpload<VaultUploadResponse>(
        '/api/model-intelligence/vault/upload',
        form
      );

      setUploadNotice({
        kind: 'success',
        message: `${res.artifact.sanitizedFilename} preserved as v${res.version.versionNumber} (${formatBytes(res.version.byteSize)})`,
        detail: `SHA-256 ${res.version.sha256.slice(0, 16)}… · ${
          res.physicalBlobCreated ? 'stored new blob' : 'deduplicated existing blob'
        }${res.jobId ? ` · queued ingestion job ${res.jobId}` : ''}`,
      });

      await loadArtifacts();
      await loadVersionHistory(res.artifact);
      if (res.jobId || jobsEnabled) {
        await loadJobs(true);
      }
    } catch (err) {
      setUploadNotice({
        kind: 'error',
        message: err instanceof Error ? err.message : 'File upload rejected.',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDownloadVersion = async (
    artifact: VaultArtifactDto,
    versionNumber?: number
  ) => {
    const key = `${artifact.artifactId}:${versionNumber ?? 'latest'}`;
    setDownloadingKey(key);
    try {
      const qs = versionNumber ? `?version=${versionNumber}` : '';
      const result = await apiDownload(
        `/api/model-intelligence/vault/artifacts/${encodeURIComponent(artifact.artifactId)}/download${qs}`
      );
      const targetName =
        versionNumber && versionNumber !== artifact.latestVersionNumber
          ? `${artifact.sanitizedFilename}.v${versionNumber}`
          : result.filename || artifact.sanitizedFilename;
      triggerBlobDownload(result.blob, targetName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download artifact bytes.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleConfirmDeleteOrArchive = async () => {
    if (!pendingAction) return;
    setActionBusy(true);
    setError(null);
    try {
      const qs = pendingAction.mode === 'archive' ? '?mode=archive' : '';
      await apiRequest(
        `/api/model-intelligence/vault/artifacts/${encodeURIComponent(pendingAction.artifactId)}${qs}`,
        { method: 'DELETE' }
      );
      if (pendingAction.mode === 'delete') {
        setSelectedArtifact(null);
        setVersions([]);
      }
      setPendingAction(null);
      await loadArtifacts();
      if (selectedArtifact && pendingAction.mode === 'archive') {
        await loadVersionHistory({ ...selectedArtifact, status: 'archived' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update artifact.');
    } finally {
      setActionBusy(false);
    }
  };

  const copyHash = async (sha256: string) => {
    try {
      await navigator.clipboard.writeText(sha256);
      setCopiedSha(sha256);
      setTimeout(() => setCopiedSha(null), 1600);
    } catch {}
  };

  return (
    <div className="space-y-6">
      {/* Header & Preservation Boundary */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            <Lock className="size-3.5 text-brand-accent" />
            <span>Model Intelligence · Phase 1</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Raw Vault
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Immutable content-addressed storage preserving original customer files by SHA-256 prior to extraction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-muted-foreground tabular-nums">
          <span>
            Driver:{' '}
            <strong className="text-foreground">
              {capabilities?.storageDriver || 'local'}
            </strong>
          </span>
          <span>·</span>
          <span>
            Cap:{' '}
            <strong className="text-foreground">
              {capabilities ? formatBytes(capabilities.maxUploadBytes) : '50 MB'}
            </strong>
          </span>
          <span>·</span>
          <span>
            Artifacts: <strong className="text-foreground">{totalCount}</strong>
          </span>
        </div>
      </div>

      {/* Upload Dropzone & Version Lineage Controls */}
      <div className="rounded-none border border-border bg-card p-5 shadow-subtle space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleUploadFiles(e.dataTransfer.files);
          }}
          onClick={() => !uploading && fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={cn(
            'flex flex-col items-center justify-center rounded-none border-2 border-dashed px-6 py-8 text-center transition-colors cursor-pointer',
            dragActive
              ? 'border-brand-accent bg-indigo-50/40'
              : 'border-border bg-secondary/25 hover:border-slate-400 hover:bg-secondary/45',
            uploading && 'opacity-65 pointer-events-none'
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => void handleUploadFiles(e.target.files)}
            accept={
              capabilities?.supportedExtensions?.map((ext) => `.${ext}`).join(',') || undefined
            }
          />
          <div className="flex size-10 items-center justify-center rounded-none border border-border bg-card shadow-subtle">
            {uploading ? (
              <RefreshCw className="size-4 animate-spin text-brand-accent" />
            ) : (
              <Upload className="size-4 text-foreground" />
            )}
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">
            {uploading ? 'Streaming to immutable vault…' : 'Drop a source file or click to ingest'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, JSON, HTML, XML, PNG, JPEG, GIF, WEBP, BMP, TIFF
          </p>
        </div>

        {/* Optional Source Key for Immutable Versioning */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              Source Type
            </label>
            <input
              type="text"
              value={sourceTypeInput}
              onChange={(e) => setSourceTypeInput(e.target.value)}
              placeholder="upload"
              className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              Source ID (Optional — reuse an existing ID to append immutable v2, v3…)
            </label>
            <input
              type="text"
              value={sourceIdInput}
              onChange={(e) => setSourceIdInput(e.target.value)}
              placeholder="e.g. policy-handbook-q4 (leave blank for standalone upload)"
              className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
            />
          </div>
        </div>

        {uploadNotice && (
          <div
            role="status"
            className={cn(
              'flex items-start justify-between gap-3 rounded-none border px-4 py-3 text-xs',
              uploadNotice.kind === 'success'
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                : 'border-rose-200 bg-rose-50/70 text-rose-950'
            )}
          >
            <div>
              <div className="font-medium">{uploadNotice.message}</div>
              {uploadNotice.detail && (
                <div className="mt-0.5 font-mono text-[11px] opacity-80">
                  {uploadNotice.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setUploadNotice(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss upload notice"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Async Ingestion Jobs (visible when async ingest is enabled or jobs exist) */}
      {(jobsEnabled || jobs.length > 0) && (
        <div className="rounded-none border border-border bg-card shadow-subtle overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
            <div className="flex items-center gap-2">
              <Clock className="size-4 text-brand-accent" />
              <div>
                <h2 className="text-xs font-semibold text-foreground">Async Ingestion Jobs</h2>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {hasActiveJobs
                    ? 'Auto-polling every 4s while jobs are queued or processing'
                    : 'Background extraction and embedding queue status'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadJobs(false)}
              disabled={jobsLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-none border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3', jobsLoading && 'animate-spin')} />
              <span>Refresh</span>
            </button>
          </div>

          {jobs.length === 0 ? (
            <div className="px-5 py-6 text-xs text-muted-foreground">
              Async ingestion queue is active. Uploaded files will appear here as they are extracted and indexed.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2">Job ID</th>
                    <th className="px-4 py-2">File ID</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2">Attempts</th>
                    <th className="px-4 py-2">Updated</th>
                    <th className="px-4 py-2">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-foreground whitespace-nowrap">
                        {job.id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {job.fileId}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase',
                            job.status === 'completed'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : job.status === 'failed'
                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                : job.status === 'processing'
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                                  : 'border-amber-200 bg-amber-50 text-amber-800'
                          )}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums">
                        {job.attempts}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {formatDateTime(job.updatedAt)}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-rose-700 max-w-[260px] truncate">
                        {job.error || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search filename or source ID..."
            className="h-9 w-full rounded-none border border-border bg-card pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by format category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 rounded-none border border-border bg-card px-2.5 text-xs text-foreground focus:border-brand-accent focus:outline-none"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by vault status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'active' | 'archived' | 'all')
            }
            className="h-9 rounded-none border border-border bg-card px-2.5 text-xs text-foreground focus:border-brand-accent focus:outline-none"
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All Statuses</option>
          </select>

          <button
            type="button"
            onClick={() => void loadArtifacts()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-none border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <AlertTriangle className="size-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Split: Artifact Table + Inspector */}
      <div className={cn('grid gap-6', selectedArtifact ? 'lg:grid-cols-12' : 'grid-cols-1')}>
        <div
          className={cn(
            'rounded-none border border-border bg-card shadow-subtle overflow-hidden',
            selectedArtifact ? 'lg:col-span-7' : 'col-span-1'
          )}
        >
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-16">
              <div className="size-5 rounded-full border-2 border-border border-t-brand-accent animate-spin" />
              <span className="font-mono text-xs text-muted-foreground">Loading vault records…</span>
            </div>
          ) : artifacts.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <FileArchive className="size-8 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-medium text-foreground">
                No preserved files match this view
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Ingest a document, spreadsheet, dataset, or image above to compute its SHA-256 hash and store its exact original bytes.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-2.5 pl-4 pr-3">File</th>
                    <th className="py-2.5 px-3">Size</th>
                    <th className="py-2.5 px-3">SHA-256</th>
                    <th className="py-2.5 px-3">Ver</th>
                    <th className="py-2.5 px-3">Stage</th>
                    <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-xs">
                  {artifacts.map((art) => {
                    const isSelected = selectedArtifact?.artifactId === art.artifactId;
                    return (
                      <tr
                        key={art.artifactId}
                        onClick={() => void loadVersionHistory(art)}
                        className={cn(
                          'cursor-pointer transition-colors hover:bg-secondary/35',
                          isSelected && 'bg-indigo-50/45'
                        )}
                      >
                        <td className="py-3 pl-4 pr-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className="size-4 shrink-0 text-muted-foreground" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground max-w-[240px]">
                                {art.sanitizedFilename}
                              </div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                .{art.fileExtension} · {art.fileCategory}
                                {art.status === 'archived' ? ' · archived' : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-foreground tabular-nums whitespace-nowrap">
                          {formatBytes(art.byteSize)}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                          {art.latestSha256.slice(0, 12)}…
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-foreground tabular-nums whitespace-nowrap">
                          v{art.latestVersionNumber}
                        </td>
                        <td className="py-3 px-3 font-mono text-[10px] uppercase tracking-wide text-muted-foreground whitespace-nowrap">
                          NOT PROCESSED
                        </td>
                        <td
                          className="py-3 pl-3 pr-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void handleDownloadVersion(art)}
                            disabled={downloadingKey === `${art.artifactId}:latest`}
                            title="Download exact original bytes"
                            className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 font-mono text-[11px] text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
                          >
                            <Download className="size-3" />
                            <span>Raw</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Inspector Drawer */}
        {selectedArtifact && (
          <div className="lg:col-span-5 rounded-none border border-border bg-card p-5 shadow-subtle space-y-5 self-start">
            <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {selectedArtifact.artifactId}
                </div>
                <h2 className="mt-1 truncate text-base font-semibold text-foreground">
                  {selectedArtifact.sanitizedFilename}
                </h2>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {selectedArtifact.mimeType} · {formatBytes(selectedArtifact.byteSize)} · v
                  {selectedArtifact.latestVersionNumber}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedArtifact(null);
                  setVersions([]);
                  setPendingAction(null);
                }}
                aria-label="Close inspector"
                className="rounded-none p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Metadata & Digest */}
            <dl className="space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="font-mono text-[11px] text-muted-foreground">SHA-256</dt>
                <dd className="flex items-center gap-1.5 font-mono text-[11px] text-foreground text-right break-all">
                  <span>{selectedArtifact.latestSha256}</span>
                  <button
                    type="button"
                    onClick={() => void copyHash(selectedArtifact.latestSha256)}
                    aria-label="Copy SHA-256"
                    className="shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                  >
                    {copiedSha === selectedArtifact.latestSha256 ? (
                      <Check className="size-3 text-emerald-600" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                  </button>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="font-mono text-[11px] text-muted-foreground">Processing State</dt>
                <dd className="font-mono text-[11px] font-medium text-amber-700">
                  NOT PROCESSED (Raw bytes preserved)
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="font-mono text-[11px] text-muted-foreground">Source</dt>
                <dd className="font-mono text-[11px] text-foreground">
                  {selectedArtifact.sourceType}
                  {selectedArtifact.sourceId ? ` / ${selectedArtifact.sourceId}` : ''}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="font-mono text-[11px] text-muted-foreground">Storage Key</dt>
                <dd className="truncate font-mono text-[11px] text-muted-foreground max-w-[260px]">
                  {versions[0]
                    ? `${versions[0].storageDriver}: ${versions[0].storageKey}`
                    : `${capabilities?.storageDriver || 'local'}: sha256/${selectedArtifact.latestSha256.slice(0, 12)}…`}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="font-mono text-[11px] text-muted-foreground">Updated</dt>
                <dd className="font-mono text-[11px] text-foreground tabular-nums">
                  {formatDateTime(selectedArtifact.updatedAt)}
                </dd>
              </div>
            </dl>

            {/* Version History */}
            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  <History className="size-3.5" />
                  <span>Immutable Versions</span>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {versions.length} total
                </span>
              </div>

              {versionsLoading ? (
                <div className="py-4 font-mono text-xs text-muted-foreground">
                  Loading versions…
                </div>
              ) : (
                <div className="divide-y divide-border rounded-none border border-border">
                  {versions.map((ver) => (
                    <div
                      key={ver.versionId}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-foreground tabular-nums">
                          v{ver.versionNumber}{' '}
                          <span className="font-normal text-muted-foreground">
                            · {formatBytes(ver.byteSize)}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          {ver.sha256.slice(0, 16)}… · {formatDateTime(ver.createdAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadVersion(selectedArtifact, ver.versionNumber)
                        }
                        disabled={
                          downloadingKey === `${selectedArtifact.artifactId}:${ver.versionNumber}`
                        }
                        className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 font-mono text-[11px] text-foreground hover:bg-secondary cursor-pointer"
                      >
                        <Download className="size-3" />
                        <span>v{ver.versionNumber}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Archive / Delete Controls */}
            <div className="border-t border-border pt-4 space-y-3">
              {pendingAction && pendingAction.artifactId === selectedArtifact.artifactId ? (
                <div className="rounded-none border border-rose-200 bg-rose-50/70 p-3 text-xs space-y-2.5">
                  <p className="font-medium text-rose-950">
                    {pendingAction.mode === 'archive'
                      ? 'Archive this artifact? All immutable versions and blobs remain intact.'
                      : 'Delete this artifact? Unreferenced physical blobs will be garbage-collected.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleConfirmDeleteOrArchive()}
                      className="inline-flex h-8 items-center rounded-none bg-rose-700 px-3 text-xs font-medium text-white hover:bg-rose-800 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy ? 'Working…' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setPendingAction(null)}
                      className="inline-flex h-8 items-center rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  {selectedArtifact.status !== 'archived' ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          artifactId: selectedArtifact.artifactId,
                          mode: 'archive',
                        })
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                    >
                      <Archive className="size-3.5" />
                      <span>Archive</span>
                    </button>
                  ) : (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Status: archived
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setPendingAction({
                        artifactId: selectedArtifact.artifactId,
                        mode: 'delete',
                      })
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-none border border-rose-200 bg-rose-50/70 px-3 text-xs font-medium text-rose-800 hover:bg-rose-100 cursor-pointer"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
