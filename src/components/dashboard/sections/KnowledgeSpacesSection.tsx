import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRightLeft,
  Check,
  Eye,
  EyeOff,
  FileText,
  FolderLock,
  History,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldBan,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

type SpaceStatus = 'active' | 'archived' | 'deleted';
type GovernanceState = 'INCLUDED' | 'EXCLUDED';
type TabId = 'documents' | 'governance' | 'permissions' | 'redaction' | 'audit';

interface KnowledgeSpaceDto {
  spaceId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  description: string;
  status: SpaceStatus;
  configuration: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  documentCount?: number;
  storageUsageBytes?: number;
}

interface SpaceDocumentDto {
  id: string;
  spaceId: string;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string | null;
  governanceState: GovernanceState;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  addedAt: string;
  updatedAt: string;
  artifactFilename?: string;
  artifactCategory?: string;
  fileExtension?: string;
  byteSize?: number;
  blockCount?: number;
  extractionStatus?: string;
}

interface AvailableVaultDocumentDto {
  artifactId: string;
  artifactVersionId: string;
  versionNumber: number;
  originalFilename: string;
  fileCategory: string;
  fileExtension: string;
  byteSize: number;
  projectId: string | null;
  extractionId: string | null;
  extractionStatus: string | null;
  blockCount: number;
  createdAt: string;
}

interface GovernancePolicyDto {
  policyId: string;
  policyName: string;
  defaultInclusionState: GovernanceState;
  defaultTrainingBlocked: boolean;
  autoRedactionEnabled: boolean;
  updatedAt: string;
}

interface GovernanceDecisionDto {
  decisionId: string;
  artifactVersionId: string;
  blockId: string | null;
  inclusionState: GovernanceState;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  reason: string | null;
  decidedByUserId: string | null;
  createdAt: string;
}

interface ResourcePermissionDto {
  permissionId: string;
  resourceType: 'space' | 'document' | 'block';
  resourceId: string;
  subjectType: 'user' | 'role' | 'api_key';
  subjectId: string;
  accessLevel: 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';
  createdAt: string;
}

interface RedactionRuleDto {
  ruleId: string;
  spaceId: string | null;
  ruleName: string;
  ruleType: 'email' | 'phone' | 'credit_card' | 'ssn' | 'custom_regex' | 'sensitive_term';
  pattern: string;
  maskReplacement: string;
  isActive: boolean;
}

interface RedactedPreviewDto {
  transformationVersion: number;
  totalReplacements: number;
  rulesApplied: Array<{ ruleType: string; ruleName: string; matchesCount: number }>;
  redactedBlocks: Array<{
    blockId: string;
    blockType: string;
    contentText: string;
    pageNumber: number | null;
    redacted: boolean;
    replacementsCount: number;
  }>;
  createdAt: string;
}

interface AccessAuditDto {
  auditId: string;
  action: string;
  actorType: string;
  actorId: string;
  purpose: string;
  decision: 'ALLOWED' | 'DENIED';
  denialReason: string | null;
  artifactVersionId: string | null;
  createdAt: string;
}

function formatBytes(bytes: number | undefined): string {
  const n = Number(bytes ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(iso: string | null | undefined): string {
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

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function KnowledgeSpacesSection({ selectedProjectId }: { selectedProjectId: string }) {
  const [spaces, setSpaces] = useState<KnowledgeSpaceDto[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('documents');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTrainingBlocked, setNewTrainingBlocked] = useState(false);
  const [newAutoRedact, setNewAutoRedact] = useState(false);
  const [savingSpace, setSavingSpace] = useState(false);

  const [editingName, setEditingName] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<'archive' | 'delete' | null>(null);

  const [documents, setDocuments] = useState<SpaceDocumentDto[]>([]);
  const [availableDocs, setAvailableDocs] = useState<AvailableVaultDocumentDto[]>([]);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [docSearch, setDocSearch] = useState('');
  const [moveDocVersionId, setMoveDocVersionId] = useState<string | null>(null);
  const [moveTargetSpaceId, setMoveTargetSpaceId] = useState<string>('');

  const [policy, setPolicy] = useState<GovernancePolicyDto | null>(null);
  const [decisions, setDecisions] = useState<GovernanceDecisionDto[]>([]);
  const [policyDraft, setPolicyDraft] = useState({
    defaultInclusionState: 'INCLUDED' as GovernanceState,
    defaultTrainingBlocked: false,
    autoRedactionEnabled: false,
  });

  const [permissions, setPermissions] = useState<ResourcePermissionDto[]>([]);
  const [permSubjectType, setPermSubjectType] = useState<'role' | 'user' | 'api_key'>('role');
  const [permSubjectId, setPermSubjectId] = useState('viewer');
  const [permAccessLevel, setPermAccessLevel] = useState<'viewer' | 'editor' | 'admin' | 'owner' | 'deny'>('viewer');

  const [rules, setRules] = useState<RedactionRuleDto[]>([]);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleType, setNewRuleType] = useState<RedactionRuleDto['ruleType']>('sensitive_term');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleMask, setNewRuleMask] = useState('[REDACTED]');
  const [previewDoc, setPreviewDoc] = useState<{ filename: string; data: RedactedPreviewDto } | null>(null);

  const [auditItems, setAuditItems] = useState<AccessAuditDto[]>([]);
  const [tabLoading, setTabLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selectedSpace = useMemo(
    () => spaces.find((s) => s.spaceId === selectedSpaceId) ?? null,
    [spaces, selectedSpaceId]
  );

  const otherActiveSpaces = useMemo(
    () => spaces.filter((s) => s.spaceId !== selectedSpaceId && s.status === 'active'),
    [spaces, selectedSpaceId]
  );

  const showNotice = useCallback((kind: 'success' | 'error', message: string) => {
    setNotice({ kind, message });
  }, []);

  const loadSpaces = useCallback(async () => {
    setLoadingSpaces(true);
    try {
      const qs = new URLSearchParams();
      if (includeArchived) qs.set('includeArchived', 'true');
      if (selectedProjectId) qs.set('projectId', selectedProjectId);
      const data = await apiRequest<{ spaces: KnowledgeSpaceDto[] }>(
        `/api/model-intelligence/spaces?${qs.toString()}`
      );
      setSpaces(data.spaces);
      setSelectedSpaceId((prev) => {
        if (prev && data.spaces.some((s) => s.spaceId === prev)) return prev;
        return data.spaces[0]?.spaceId ?? null;
      });
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Failed to load Knowledge Spaces.'));
    } finally {
      setLoadingSpaces(false);
    }
  }, [includeArchived, selectedProjectId, showNotice]);

  useEffect(() => {
    void loadSpaces();
  }, [loadSpaces]);

  const loadSpaceTab = useCallback(
    async (spaceId: string, tab: TabId) => {
      setTabLoading(true);
      try {
        if (tab === 'documents') {
          const data = await apiRequest<{ documents: SpaceDocumentDto[] }>(
            `/api/model-intelligence/spaces/${spaceId}/documents`
          );
          setDocuments(data.documents);
        } else if (tab === 'governance') {
          const data = await apiRequest<{
            policy: GovernancePolicyDto | null;
            decisions: GovernanceDecisionDto[];
          }>(`/api/model-intelligence/spaces/${spaceId}/governance`);
          setPolicy(data.policy);
          setDecisions(data.decisions);
          if (data.policy) {
            setPolicyDraft({
              defaultInclusionState: data.policy.defaultInclusionState,
              defaultTrainingBlocked: data.policy.defaultTrainingBlocked,
              autoRedactionEnabled: data.policy.autoRedactionEnabled,
            });
          }
        } else if (tab === 'permissions') {
          const data = await apiRequest<{ permissions: ResourcePermissionDto[] }>(
            `/api/model-intelligence/spaces/${spaceId}/permissions`
          );
          setPermissions(data.permissions);
        } else if (tab === 'redaction') {
          const [rulesRes, docsRes] = await Promise.all([
            apiRequest<{ rules: RedactionRuleDto[] }>(
              `/api/model-intelligence/spaces/${spaceId}/redaction/rules?includeInactive=true`
            ),
            apiRequest<{ documents: SpaceDocumentDto[] }>(
              `/api/model-intelligence/spaces/${spaceId}/documents`
            ),
          ]);
          setRules(rulesRes.rules);
          setDocuments(docsRes.documents);
        } else if (tab === 'audit') {
          const data = await apiRequest<{ audit: AccessAuditDto[] }>(
            `/api/model-intelligence/spaces/${spaceId}/audit?limit=100`
          );
          setAuditItems(data.audit);
        }
      } catch (err) {
        showNotice('error', getErrorMessage(err, `Failed to load ${tab}.`));
      } finally {
        setTabLoading(false);
      }
    },
    [showNotice]
  );

  useEffect(() => {
    if (!selectedSpaceId) return;
    void loadSpaceTab(selectedSpaceId, activeTab);
  }, [selectedSpaceId, activeTab, loadSpaceTab]);

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSavingSpace(true);
    try {
      const res = await apiRequest<{ space: KnowledgeSpaceDto }>('/api/model-intelligence/spaces', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDesc.trim(),
          projectId: selectedProjectId || undefined,
          configuration: {
            defaultTrainingBlocked: newTrainingBlocked,
            autoRedactOnAdd: newAutoRedact,
          },
        }),
      });
      setNewName('');
      setNewDesc('');
      setNewTrainingBlocked(false);
      setNewAutoRedact(false);
      setCreateOpen(false);
      await loadSpaces();
      setSelectedSpaceId(res.space.spaceId);
      setActiveTab('documents');
      showNotice('success', `Created Knowledge Space "${res.space.name}".`);
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to create Knowledge Space.'));
    } finally {
      setSavingSpace(false);
    }
  };

  const handleRenameSpace = async () => {
    if (!selectedSpace || !renameValue.trim()) return;
    setBusyKey('rename');
    try {
      await apiRequest(`/api/model-intelligence/spaces/${selectedSpace.spaceId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: renameValue.trim() }),
      });
      setEditingName(false);
      await loadSpaces();
      showNotice('success', 'Space renamed.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to rename Space.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteOrArchiveSpace = async (mode: 'archive' | 'delete') => {
    if (!selectedSpace) return;
    setBusyKey(`space-${mode}`);
    try {
      const queryMode = mode === 'archive' ? 'archive' : 'soft_delete';
      await apiRequest(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}?mode=${queryMode}`,
        { method: 'DELETE' }
      );
      setConfirmDelete(null);
      await loadSpaces();
      showNotice(
        'success',
        mode === 'archive'
          ? 'Space archived. Raw Vault artifacts remain untouched.'
          : 'Space removed. Original Raw Vault artifacts remain untouched.'
      );
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to update Space status.'));
    } finally {
      setBusyKey(null);
    }
  };

  const openAddDocuments = async () => {
    setAddModalOpen(true);
    setDocSearch('');
    try {
      const qs = selectedProjectId ? `?projectId=${encodeURIComponent(selectedProjectId)}` : '';
      const data = await apiRequest<{ documents: AvailableVaultDocumentDto[] }>(
        `/api/model-intelligence/spaces/available-documents${qs}`
      );
      setAvailableDocs(data.documents);
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to load Raw Vault documents.'));
    }
  };

  const handleAddDocument = async (doc: AvailableVaultDocumentDto) => {
    if (!selectedSpace) return;
    setBusyKey(`add-${doc.artifactVersionId}`);
    try {
      await apiRequest(`/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          artifactId: doc.artifactId,
          artifactVersionId: doc.artifactVersionId,
          extractionId: doc.extractionId,
        }),
      });
      await Promise.all([loadSpaceTab(selectedSpace.spaceId, 'documents'), loadSpaces()]);
      showNotice('success', `Added "${doc.originalFilename}" to ${selectedSpace.name}.`);
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to add document.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveDocument = async (artifactVersionId: string, filename?: string) => {
    if (!selectedSpace) return;
    setBusyKey(`rm-${artifactVersionId}`);
    try {
      await apiRequest(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents/${artifactVersionId}`,
        { method: 'DELETE' }
      );
      await Promise.all([loadSpaceTab(selectedSpace.spaceId, 'documents'), loadSpaces()]);
      showNotice(
        'success',
        `Removed "${filename ?? 'document'}" from this Space. Raw Vault file was kept intact.`
      );
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to remove document.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMoveDocument = async (artifactVersionId: string) => {
    if (!selectedSpace || !moveTargetSpaceId) return;
    setBusyKey(`move-${artifactVersionId}`);
    try {
      await apiRequest(`/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents/move`, {
        method: 'POST',
        body: JSON.stringify({
          toSpaceId: moveTargetSpaceId,
          artifactVersionId,
        }),
      });
      setMoveDocVersionId(null);
      setMoveTargetSpaceId('');
      await Promise.all([loadSpaceTab(selectedSpace.spaceId, 'documents'), loadSpaces()]);
      showNotice('success', 'Document moved to target Space.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to move document.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateDocGovernance = async (
    doc: SpaceDocumentDto,
    patch: { inclusionState?: GovernanceState; isTrainingBlocked?: boolean; reason: string }
  ) => {
    if (!selectedSpace) return;
    setBusyKey(`gov-${doc.artifactVersionId}`);
    try {
      await apiRequest(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents/${doc.artifactVersionId}/governance`,
        {
          method: 'PUT',
          body: JSON.stringify({
            inclusionState: patch.inclusionState ?? doc.governanceState,
            isRedacted: doc.isRedacted,
            isTrainingBlocked:
              patch.isTrainingBlocked !== undefined
                ? patch.isTrainingBlocked
                : doc.isTrainingBlocked,
            reason: patch.reason,
          }),
        }
      );
      await loadSpaceTab(selectedSpace.spaceId, 'documents');
      showNotice('success', `Governance updated for "${doc.artifactFilename ?? 'document'}".`);
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to update governance.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSpace) return;
    setBusyKey('policy');
    try {
      const res = await apiRequest<{ policy: GovernancePolicyDto }>(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/governance`,
        {
          method: 'PUT',
          body: JSON.stringify(policyDraft),
        }
      );
      setPolicy(res.policy);
      showNotice('success', 'Space governance policy saved.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to save governance policy.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSpace || !permSubjectId.trim()) return;
    setBusyKey('perm');
    try {
      await apiRequest(`/api/model-intelligence/spaces/${selectedSpace.spaceId}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          resourceType: 'space',
          subjectType: permSubjectType,
          subjectId: permSubjectId.trim(),
          accessLevel: permAccessLevel,
        }),
      });
      await loadSpaceTab(selectedSpace.spaceId, 'permissions');
      showNotice('success', 'Permission updated.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to assign permission.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSpace || !newRuleName.trim() || !newRulePattern.trim()) return;
    setBusyKey('rule-create');
    try {
      await apiRequest(`/api/model-intelligence/spaces/${selectedSpace.spaceId}/redaction/rules`, {
        method: 'POST',
        body: JSON.stringify({
          ruleName: newRuleName.trim(),
          ruleType: newRuleType,
          pattern: newRulePattern.trim(),
          maskReplacement: newRuleMask.trim() || '[REDACTED]',
        }),
      });
      setNewRuleName('');
      setNewRulePattern('');
      await loadSpaceTab(selectedSpace.spaceId, 'redaction');
      showNotice('success', 'Redaction rule added.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to create redaction rule.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleRule = async (rule: RedactionRuleDto) => {
    if (!selectedSpace) return;
    setBusyKey(`rule-${rule.ruleId}`);
    try {
      await apiRequest(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/redaction/rules/${rule.ruleId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !rule.isActive }),
        }
      );
      await loadSpaceTab(selectedSpace.spaceId, 'redaction');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to update rule.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (!selectedSpace) return;
    setBusyKey(`rule-del-${ruleId}`);
    try {
      await apiRequest(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/redaction/rules/${ruleId}`,
        { method: 'DELETE' }
      );
      await loadSpaceTab(selectedSpace.spaceId, 'redaction');
      showNotice('success', 'Redaction rule removed.');
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to delete rule.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunRedaction = async (doc: SpaceDocumentDto) => {
    if (!selectedSpace || !doc.extractionId) return;
    setBusyKey(`redact-${doc.artifactVersionId}`);
    try {
      const res = await apiRequest<{ result: RedactedPreviewDto }>(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents/${doc.artifactVersionId}/redact`,
        {
          method: 'POST',
          body: JSON.stringify({ extractionId: doc.extractionId }),
        }
      );
      await loadSpaceTab(selectedSpace.spaceId, activeTab);
      setPreviewDoc({ filename: doc.artifactFilename ?? doc.artifactVersionId, data: res.result });
      showNotice(
        'success',
        `Redaction v${res.result.transformationVersion} complete (${res.result.totalReplacements} replacements). Original extraction remains untouched.`
      );
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'Unable to run redaction.'));
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreviewRedaction = async (doc: SpaceDocumentDto) => {
    if (!selectedSpace) return;
    setBusyKey(`preview-${doc.artifactVersionId}`);
    try {
      const data = await apiRequest<RedactedPreviewDto>(
        `/api/model-intelligence/spaces/${selectedSpace.spaceId}/documents/${doc.artifactVersionId}/redacted-preview`
      );
      setPreviewDoc({ filename: doc.artifactFilename ?? doc.artifactVersionId, data });
    } catch (err) {
      showNotice('error', getErrorMessage(err, 'No redacted preview available yet. Run redaction first.'));
    } finally {
      setBusyKey(null);
    }
  };

  const existingMemberIds = useMemo(
    () => new Set(documents.map((d) => d.artifactVersionId)),
    [documents]
  );

  const filteredAvailableDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return availableDocs;
    return availableDocs.filter(
      (d) =>
        d.originalFilename.toLowerCase().includes(q) ||
        d.fileCategory.toLowerCase().includes(q) ||
        d.fileExtension.toLowerCase().includes(q)
    );
  }, [availableDocs, docSearch]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Knowledge Spaces</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Govern what AI models can retrieve, what stays private, and what is excluded from training. Deleting a Space never deletes original Raw Vault files.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSpaces()}
            className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="size-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="size-3.5" />
            <span>New Space</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={cn(
            'flex items-center justify-between gap-3 rounded-none border px-4 py-2.5 text-xs',
            notice.kind === 'error'
              ? 'border-destructive/40 bg-destructive/5 text-destructive'
              : 'border-emerald-600/30 bg-emerald-600/5 text-emerald-800'
          )}
        >
          <span className="flex items-center gap-2">
            {notice.kind === 'error' ? (
              <AlertTriangle className="size-3.5 shrink-0" />
            ) : (
              <Check className="size-3.5 shrink-0" />
            )}
            {notice.message}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current/70 hover:text-current cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {createOpen && (
        <form
          onSubmit={(e) => void handleCreateSpace(e)}
          className="rounded-none border border-border bg-card p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Create Knowledge Space</h2>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Close form"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Space name</span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Legal Contracts, Support Playbook"
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Description</span>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Purpose and audience for this governed environment"
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-foreground">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={newTrainingBlocked}
                onChange={(e) => setNewTrainingBlocked(e.target.checked)}
                className="rounded border-border"
              />
              <span>Block model training by default (retrieval still permitted)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={newAutoRedact}
                onChange={(e) => setNewAutoRedact(e.target.checked)}
                className="rounded border-border"
              />
              <span>Auto-redact new documents on add</span>
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-9 rounded-none border border-border px-3 text-xs font-medium text-foreground hover:bg-muted/60 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSpace || !newName.trim()}
              className="h-9 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {savingSpace ? 'Creating...' : 'Create Space'}
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {spaces.length} {spaces.length === 1 ? 'Space' : 'Spaces'}
            </span>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="rounded border-border"
              />
              <span>Show archived</span>
            </label>
          </div>

          <div className="divide-y divide-border rounded-none border border-border bg-card overflow-hidden">
            {loadingSpaces ? (
              <div className="p-4 space-y-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 rounded bg-muted/60 animate-pulse" />
                ))}
              </div>
            ) : spaces.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <FolderLock className="mx-auto size-7 text-muted-foreground/60" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">No Knowledge Spaces yet</p>
                  <p className="text-xs text-muted-foreground">
                    Create a Space to organize extracted documents and enforce privacy rules.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-none bg-primary px-3 text-xs font-medium text-primary-foreground cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  <span>Create first Space</span>
                </button>
              </div>
            ) : (
              spaces.map((space) => {
                const active = space.spaceId === selectedSpaceId;
                return (
                  <button
                    key={space.spaceId}
                    type="button"
                    onClick={() => {
                      setSelectedSpaceId(space.spaceId);
                      setEditingName(false);
                      setConfirmDelete(null);
                      setPreviewDoc(null);
                    }}
                    className={cn(
                      'w-full px-4 py-3.5 text-left transition-colors cursor-pointer',
                      active ? 'bg-muted/70' : 'hover:bg-muted/30'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {space.name}
                      </span>
                      {space.status === 'archived' && (
                        <span className="text-[11px] font-medium text-amber-700">Archived</span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {space.description || 'No description'}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                      <span>{space.documentCount ?? 0} docs</span>
                      <span>·</span>
                      <span>{formatBytes(space.storageUsageBytes)}</span>
                      {space.projectId && (
                        <>
                          <span>·</span>
                          <span className="truncate">{space.projectId}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="lg:col-span-8 min-w-0">
          {!selectedSpace ? (
            <div className="rounded-none border border-border bg-card p-10 text-center text-sm text-muted-foreground">
              Select a Knowledge Space to manage documents, permissions, governance, redaction, and access history.
            </div>
          ) : (
            <div className="rounded-none border border-border bg-card overflow-hidden">
              <div className="border-b border-border px-5 py-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {editingName ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="h-8 flex-1 rounded-none border border-border bg-background px-2.5 text-sm text-foreground"
                        />
                        <button
                          type="button"
                          disabled={busyKey === 'rename'}
                          onClick={() => void handleRenameSpace()}
                          className="h-8 rounded-none bg-primary px-3 text-xs font-medium text-primary-foreground cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingName(false)}
                          className="h-8 rounded-none border border-border px-2.5 text-xs text-foreground cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <h2 className="text-lg font-semibold text-foreground truncate">
                        {selectedSpace.name}
                      </h2>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                      <span>{selectedSpace.spaceId}</span>
                      <span>·</span>
                      <span>{selectedSpace.status}</span>
                      <span>·</span>
                      <span>{selectedSpace.documentCount ?? 0} documents</span>
                      <span>·</span>
                      <span>{formatBytes(selectedSpace.storageUsageBytes)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameValue(selectedSpace.name);
                        setEditingName(true);
                      }}
                      className="h-8 rounded-none border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted/60 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Rename
                    </button>
                    {selectedSpace.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete('archive')}
                        className="inline-flex h-8 items-center gap-1 rounded-none border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted/60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Archive className="size-3.5" />
                        <span>Archive</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDelete('delete')}
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-destructive/40 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="size-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {confirmDelete && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-xs">
                    <span className="text-foreground">
                      {confirmDelete === 'archive'
                        ? 'Archive this Space? Retrieval and training access will be blocked while Raw Vault files remain untouched.'
                        : 'Delete this Space? Only the Space and its governance rules are removed — original Raw Vault artifacts are preserved.'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        className="h-7 rounded border border-border bg-background px-2.5 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `space-${confirmDelete}`}
                        onClick={() => void handleDeleteOrArchiveSpace(confirmDelete)}
                        className="h-7 rounded bg-destructive px-2.5 text-xs font-medium text-destructive-foreground cursor-pointer"
                      >
                        Confirm {confirmDelete}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-1 overflow-x-auto border-t border-border pt-3">
                  {(
                    [
                      { id: 'documents', label: 'Documents', icon: FileText },
                      { id: 'governance', label: 'Governance', icon: Shield },
                      { id: 'permissions', label: 'Permissions', icon: KeyRound },
                      { id: 'redaction', label: 'Redaction', icon: EyeOff },
                      { id: 'audit', label: 'Audit log', icon: History },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={cn(
                          'inline-flex h-8 items-center gap-1.5 rounded-none px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
                          active
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                        )}
                      >
                        <Icon className="size-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-5">
                {tabLoading ? (
                  <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-10 rounded bg-muted/60 animate-pulse" />
                    ))}
                  </div>
                ) : activeTab === 'documents' ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-muted-foreground">
                        <strong>Retrieval access</strong> controls whether a document can be searched or cited.{' '}
                        <strong>Training permission</strong> independently controls whether it can be used for fine-tuning or dataset export.
                      </p>
                      <button
                        type="button"
                        onClick={() => void openAddDocuments()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-none bg-primary px-3 text-xs font-medium text-primary-foreground cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Plus className="size-3.5" />
                        <span>Add document</span>
                      </button>
                    </div>

                    {documents.length === 0 ? (
                      <div className="rounded-none border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                        No documents assigned to this Space yet. Add extracted documents from Raw Vault.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground">
                              <th className="py-2 pr-3 font-medium">Document</th>
                              <th className="py-2 px-3 font-medium">Status</th>
                              <th className="py-2 px-3 font-medium">Retrieval</th>
                              <th className="py-2 px-3 font-medium">Training</th>
                              <th className="py-2 pl-3 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {documents.map((doc) => {
                              const extractionMissing = !doc.extractionId;
                              const extractionFailed = doc.extractionStatus === 'failed';
                              return (
                                <tr key={doc.id} className="hover:bg-muted/20">
                                  <td className="py-3 pr-3">
                                    <div className="font-medium text-foreground">
                                      {doc.artifactFilename ?? doc.artifactVersionId}
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                      <span>{formatBytes(doc.byteSize)}</span>
                                      <span>·</span>
                                      <span>{doc.blockCount ?? 0} blocks</span>
                                      {extractionFailed ? (
                                        <>
                                          <span>·</span>
                                          <span className="text-destructive">Extraction failed</span>
                                        </>
                                      ) : extractionMissing ? (
                                        <>
                                          <span>·</span>
                                          <span className="text-amber-700">No extraction linked</span>
                                        </>
                                      ) : null}
                                      {doc.isRedacted && (
                                        <>
                                          <span>·</span>
                                          <span className="text-amber-700">Redacted</span>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3">
                                    <span
                                      className={cn(
                                        'font-medium',
                                        doc.governanceState === 'INCLUDED'
                                          ? 'text-emerald-700'
                                          : 'text-destructive'
                                      )}
                                    >
                                      {doc.governanceState === 'INCLUDED' ? 'Included' : 'Excluded'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-3">
                                    <button
                                      type="button"
                                      disabled={busyKey === `gov-${doc.artifactVersionId}`}
                                      onClick={() =>
                                        void handleUpdateDocGovernance(doc, {
                                          inclusionState:
                                            doc.governanceState === 'INCLUDED' ? 'EXCLUDED' : 'INCLUDED',
                                          reason:
                                            doc.governanceState === 'INCLUDED'
                                              ? 'Excluded from retrieval via dashboard'
                                              : 'Included for retrieval via dashboard',
                                        })
                                      }
                                      className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium text-foreground hover:bg-muted/60 cursor-pointer whitespace-nowrap"
                                    >
                                      {doc.governanceState === 'INCLUDED' ? (
                                        <>
                                          <ShieldCheck className="size-3 text-emerald-700" />
                                          <span>Exclude</span>
                                        </>
                                      ) : (
                                        <>
                                          <ShieldBan className="size-3 text-destructive" />
                                          <span>Include</span>
                                        </>
                                      )}
                                    </button>
                                  </td>
                                  <td className="py-3 px-3">
                                    <button
                                      type="button"
                                      disabled={busyKey === `gov-${doc.artifactVersionId}`}
                                      onClick={() =>
                                        void handleUpdateDocGovernance(doc, {
                                          isTrainingBlocked: !doc.isTrainingBlocked,
                                          reason: !doc.isTrainingBlocked
                                            ? 'Blocked from model training via dashboard'
                                            : 'Training allowed via dashboard',
                                        })
                                      }
                                      className={cn(
                                        'inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium cursor-pointer whitespace-nowrap',
                                        doc.isTrainingBlocked
                                          ? 'border-amber-500/40 text-amber-800 bg-amber-500/5'
                                          : 'border-border text-foreground hover:bg-muted/60'
                                      )}
                                    >
                                      {doc.isTrainingBlocked ? 'Training blocked' : 'Training allowed'}
                                    </button>
                                  </td>
                                  <td className="py-3 pl-3 text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                      {otherActiveSpaces.length > 0 && (
                                        moveDocVersionId === doc.artifactVersionId ? (
                                          <div className="inline-flex items-center gap-1">
                                            <select
                                              value={moveTargetSpaceId}
                                              onChange={(e) => setMoveTargetSpaceId(e.target.value)}
                                              className="h-7 rounded border border-border bg-background px-1.5 text-[11px]"
                                            >
                                              <option value="">Target Space</option>
                                              {otherActiveSpaces.map((s) => (
                                                <option key={s.spaceId} value={s.spaceId}>
                                                  {s.name}
                                                </option>
                                              ))}
                                            </select>
                                            <button
                                              type="button"
                                              disabled={!moveTargetSpaceId}
                                              onClick={() => void handleMoveDocument(doc.artifactVersionId)}
                                              className="h-7 rounded bg-primary px-2 text-[11px] text-primary-foreground cursor-pointer disabled:opacity-50"
                                            >
                                              Move
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setMoveDocVersionId(null)}
                                              className="h-7 px-1 text-muted-foreground cursor-pointer"
                                            >
                                              <X className="size-3" />
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setMoveDocVersionId(doc.artifactVersionId);
                                              setMoveTargetSpaceId(otherActiveSpaces[0]?.spaceId ?? '');
                                            }}
                                            title="Move to another Space"
                                            className="inline-flex h-7 items-center justify-center rounded border border-border px-2 text-muted-foreground hover:text-foreground cursor-pointer"
                                          >
                                            <ArrowRightLeft className="size-3" />
                                          </button>
                                        )
                                      )}
                                      <button
                                        type="button"
                                        disabled={busyKey === `rm-${doc.artifactVersionId}`}
                                        onClick={() =>
                                          void handleRemoveDocument(
                                            doc.artifactVersionId,
                                            doc.artifactFilename
                                          )
                                        }
                                        title="Remove from Space"
                                        className="inline-flex h-7 items-center justify-center rounded border border-border px-2 text-muted-foreground hover:text-destructive cursor-pointer"
                                      >
                                        <Trash2 className="size-3" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : activeTab === 'governance' ? (
                  <div className="space-y-6">
                    <form
                      onSubmit={(e) => void handleSavePolicy(e)}
                      className="space-y-4 border-b border-border pb-6"
                    >
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Default Space Policy</h3>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Applied automatically to new documents added to this Space unless overridden.
                        </p>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <label className="space-y-1">
                          <span className="text-xs font-medium text-muted-foreground">
                            Default inclusion
                          </span>
                          <select
                            value={policyDraft.defaultInclusionState}
                            onChange={(e) =>
                              setPolicyDraft((p) => ({
                                ...p,
                                defaultInclusionState: e.target.value as GovernanceState,
                              }))
                            }
                            className="h-9 w-full rounded-none border border-border bg-background px-2.5 text-xs text-foreground"
                          >
                            <option value="INCLUDED">Included</option>
                            <option value="EXCLUDED">Excluded</option>
                          </select>
                        </label>
                        <label className="flex items-center gap-2 pt-5 text-xs text-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={policyDraft.defaultTrainingBlocked}
                            onChange={(e) =>
                              setPolicyDraft((p) => ({
                                ...p,
                                defaultTrainingBlocked: e.target.checked,
                              }))
                            }
                          />
                          <span>Block training by default</span>
                        </label>
                        <label className="flex items-center gap-2 pt-5 text-xs text-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={policyDraft.autoRedactionEnabled}
                            onChange={(e) =>
                              setPolicyDraft((p) => ({
                                ...p,
                                autoRedactionEnabled: e.target.checked,
                              }))
                            }
                          />
                          <span>Auto-redact on add</span>
                        </label>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {policy ? `Updated ${formatDateTime(policy.updatedAt)}` : 'No policy saved yet'}
                        </span>
                        <button
                          type="submit"
                          disabled={busyKey === 'policy'}
                          className="h-8 rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground cursor-pointer"
                        >
                          {busyKey === 'policy' ? 'Saving...' : 'Save policy'}
                        </button>
                      </div>
                    </form>

                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-foreground">Decision history</h3>
                      {decisions.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No governance decisions recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-border text-xs">
                          {decisions.map((d) => (
                            <div key={d.decisionId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="font-mono text-[11px] text-foreground">
                                  {d.artifactVersionId}
                                </span>
                                {d.blockId && (
                                  <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                                    block {d.blockId}
                                  </span>
                                )}
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                  <span className={d.inclusionState === 'INCLUDED' ? 'text-emerald-700' : 'text-destructive'}>
                                    {d.inclusionState}
                                  </span>
                                  <span>·</span>
                                  <span>{d.isTrainingBlocked ? 'Training blocked' : 'Training allowed'}</span>
                                  {d.isRedacted && (
                                    <>
                                      <span>·</span>
                                      <span className="text-amber-700">Redacted</span>
                                    </>
                                  )}
                                  {d.reason && (
                                    <>
                                      <span>·</span>
                                      <span>{d.reason}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                {formatDateTime(d.createdAt)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : activeTab === 'permissions' ? (
                  <div className="space-y-6">
                    <form
                      onSubmit={(e) => void handleAddPermission(e)}
                      className="grid gap-3 border-b border-border pb-6 sm:grid-cols-4 items-end"
                    >
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">Subject type</span>
                        <select
                          value={permSubjectType}
                          onChange={(e) => setPermSubjectType(e.target.value as any)}
                          className="h-9 w-full rounded-none border border-border bg-background px-2.5 text-xs"
                        >
                          <option value="role">Role</option>
                          <option value="user">User ID</option>
                          <option value="api_key">API Key ID</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">Subject ID</span>
                        <input
                          type="text"
                          required
                          value={permSubjectId}
                          onChange={(e) => setPermSubjectId(e.target.value)}
                          placeholder="e.g. viewer, usr_123, key_abc"
                          className="h-9 w-full rounded-none border border-border bg-background px-2.5 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">Access level</span>
                        <select
                          value={permAccessLevel}
                          onChange={(e) => setPermAccessLevel(e.target.value as any)}
                          className="h-9 w-full rounded-none border border-border bg-background px-2.5 text-xs"
                        >
                          <option value="viewer">Viewer (read-only)</option>
                          <option value="editor">Editor</option>
                          <option value="admin">Admin</option>
                          <option value="owner">Owner</option>
                          <option value="deny">Deny (explicit block)</option>
                        </select>
                      </label>
                      <button
                        type="submit"
                        disabled={busyKey === 'perm'}
                        className="h-9 rounded-none bg-primary px-3 text-xs font-medium text-primary-foreground cursor-pointer"
                      >
                        Assign rule
                      </button>
                    </form>

                    {permissions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No explicit resource overrides configured. Workspace organization roles apply by default.
                      </p>
                    ) : (
                      <div className="divide-y divide-border text-xs">
                        {permissions.map((p) => (
                          <div key={p.permissionId} className="py-2.5 flex items-center justify-between gap-3">
                            <div>
                              <span className="font-mono text-foreground">{p.subjectId}</span>
                              <span className="ml-2 text-muted-foreground">
                                {p.subjectType} · {p.resourceType}
                              </span>
                            </div>
                            <span
                              className={cn(
                                'font-mono font-medium',
                                p.accessLevel === 'deny' ? 'text-destructive' : 'text-foreground'
                              )}
                            >
                              {p.accessLevel}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : activeTab === 'redaction' ? (
                  <div className="space-y-6">
                    <form
                      onSubmit={(e) => void handleCreateRule(e)}
                      className="space-y-3 border-b border-border pb-6"
                    >
                      <h3 className="text-sm font-semibold text-foreground">Add redaction rule</h3>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <input
                          type="text"
                          required
                          value={newRuleName}
                          onChange={(e) => setNewRuleName(e.target.value)}
                          placeholder="Rule name"
                          className="h-9 rounded-none border border-border bg-background px-2.5 text-xs"
                        />
                        <select
                          value={newRuleType}
                          onChange={(e) => setNewRuleType(e.target.value as any)}
                          className="h-9 rounded-none border border-border bg-background px-2.5 text-xs"
                        >
                          <option value="sensitive_term">Sensitive term</option>
                          <option value="custom_regex">Custom regex</option>
                          <option value="email">Email</option>
                          <option value="phone">Phone</option>
                          <option value="credit_card">Payment card</option>
                          <option value="ssn">National ID / SSN</option>
                        </select>
                        <input
                          type="text"
                          required
                          value={newRulePattern}
                          onChange={(e) => setNewRulePattern(e.target.value)}
                          placeholder="Term or regex pattern"
                          className="h-9 rounded-none border border-border bg-background px-2.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={newRuleMask}
                          onChange={(e) => setNewRuleMask(e.target.value)}
                          placeholder="[REDACTED]"
                          className="h-9 rounded-none border border-border bg-background px-2.5 text-xs font-mono"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={busyKey === 'rule-create'}
                        className="h-8 rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground cursor-pointer"
                      >
                        Add rule
                      </button>
                    </form>

                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-foreground">Active & inactive rules</h3>
                      <div className="divide-y divide-border text-xs">
                        {rules.map((r) => (
                          <div key={r.ruleId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className={cn('font-medium', r.isActive ? 'text-foreground' : 'text-muted-foreground line-through')}>
                                {r.ruleName}
                              </span>
                              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                                {r.ruleType} · mask {r.maskReplacement}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyKey === `rule-${r.ruleId}`}
                                onClick={() => void handleToggleRule(r)}
                                className="h-7 rounded border border-border px-2 text-[11px] hover:bg-muted/60 cursor-pointer"
                              >
                                {r.isActive ? 'Disable' : 'Enable'}
                              </button>
                              {r.spaceId === selectedSpace.spaceId && (
                                <button
                                  type="button"
                                  disabled={busyKey === `rule-del-${r.ruleId}`}
                                  onClick={() => void handleDeleteRule(r.ruleId)}
                                  className="h-7 rounded border border-border px-2 text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-border pt-5">
                      <h3 className="text-sm font-semibold text-foreground">Apply & preview on documents</h3>
                      <p className="text-xs text-muted-foreground">
                        Redaction creates a separate governed representation while keeping original extracted blocks verbatim.
                      </p>
                      <div className="divide-y divide-border text-xs">
                        {documents.map((doc) => (
                          <div key={doc.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-medium text-foreground">
                                {doc.artifactFilename ?? doc.artifactVersionId}
                              </span>
                              <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                                {doc.extractionId ? (doc.isRedacted ? 'Redacted version ready' : 'Unredacted') : 'No extraction'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!doc.extractionId || busyKey === `redact-${doc.artifactVersionId}`}
                                onClick={() => void handleRunRedaction(doc)}
                                className="h-7 rounded bg-primary px-2.5 text-[11px] font-medium text-primary-foreground disabled:opacity-40 cursor-pointer"
                              >
                                Run redaction
                              </button>
                              <button
                                type="button"
                                disabled={!doc.isRedacted || busyKey === `preview-${doc.artifactVersionId}`}
                                onClick={() => void handlePreviewRedaction(doc)}
                                className="inline-flex h-7 items-center gap-1 rounded border border-border px-2.5 text-[11px] text-foreground disabled:opacity-40 cursor-pointer"
                              >
                                <Eye className="size-3" />
                                <span>Preview</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {previewDoc && (
                      <div className="rounded-none border border-border bg-muted/20 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-xs font-semibold text-foreground">
                              Redacted preview: {previewDoc.filename}
                            </div>
                            <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                              v{previewDoc.data.transformationVersion} · {previewDoc.data.totalReplacements} replacements
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(null)}
                            className="text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <X className="size-4" />
                          </button>
                        </div>
                        <div className="max-h-72 overflow-y-auto space-y-2">
                          {previewDoc.data.redactedBlocks.map((b) => (
                            <div
                              key={b.blockId}
                              className="rounded border border-border bg-card px-3 py-2 text-xs text-foreground whitespace-pre-wrap"
                            >
                              <div className="mb-1 font-mono text-[10px] text-muted-foreground">
                                {b.blockType}
                                {b.pageNumber ? ` · p.${b.pageNumber}` : ''}
                                {b.redacted ? ` · ${b.replacementsCount} masked` : ''}
                              </div>
                              {b.contentText || '—'}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Immutable record of authorization checks, governance changes, permission edits, and redaction runs. Raw document content is never recorded here.
                    </p>
                    {auditItems.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No audit events recorded yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground">
                              <th className="py-2 pr-3 font-medium">Action</th>
                              <th className="py-2 px-3 font-medium">Decision</th>
                              <th className="py-2 px-3 font-medium">Actor</th>
                              <th className="py-2 px-3 font-medium">Purpose</th>
                              <th className="py-2 pl-3 text-right font-medium">Timestamp</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {auditItems.map((a) => (
                              <tr key={a.auditId}>
                                <td className="py-2.5 pr-3">
                                  <div className="font-mono text-[11px] text-foreground">{a.action}</div>
                                  {a.denialReason && (
                                    <div className="mt-0.5 text-[11px] text-destructive">{a.denialReason}</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  <span
                                    className={cn(
                                      'font-mono text-[11px] font-medium',
                                      a.decision === 'ALLOWED' ? 'text-emerald-700' : 'text-destructive'
                                    )}
                                  >
                                    {a.decision}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground">
                                  {a.actorType}:{a.actorId}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground">
                                  {a.purpose}
                                </td>
                                <td className="py-2.5 pl-3 text-right font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                                  {formatDateTime(a.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {addModalOpen && selectedSpace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-none border border-border bg-card shadow-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Add documents to {selectedSpace.name}</h2>
                <p className="text-xs text-muted-foreground">
                  References existing Raw Vault artifacts without duplicating files.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
                <input
                  type="text"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder="Filter by filename or format..."
                  className="h-9 w-full rounded-none border border-border bg-background pl-8 pr-3 text-xs text-foreground"
                />
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-border rounded-none border border-border">
                {filteredAvailableDocs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No matching Raw Vault documents found.
                  </div>
                ) : (
                  filteredAvailableDocs.map((doc) => {
                    const alreadyAdded = existingMemberIds.has(doc.artifactVersionId);
                    const extMissing = !doc.extractionId;
                    const extFailed = doc.extractionStatus === 'failed';
                    return (
                      <div key={doc.artifactVersionId} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-foreground">
                            {doc.originalFilename}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                            <span>v{doc.versionNumber}</span>
                            <span>·</span>
                            <span>{formatBytes(doc.byteSize)}</span>
                            <span>·</span>
                            {extFailed ? (
                              <span className="text-destructive">Extraction failed</span>
                            ) : extMissing ? (
                              <span className="text-amber-700">Not extracted yet</span>
                            ) : (
                              <span className="text-emerald-700">{doc.blockCount} blocks</span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={alreadyAdded || busyKey === `add-${doc.artifactVersionId}`}
                          onClick={() => void handleAddDocument(doc)}
                          className="h-7 rounded-none border border-border px-3 text-xs font-medium text-foreground hover:bg-muted/60 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {alreadyAdded ? 'Added' : 'Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
