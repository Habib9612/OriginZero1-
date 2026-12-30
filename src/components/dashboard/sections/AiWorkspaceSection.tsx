import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { apiRequest, getApiCsrfToken, getApiSessionToken } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

type BehaviorMode = 'grounded_only' | 'hybrid_labeled' | 'abstain_if_insufficient';
type RetrievalMode = 'hybrid' | 'keyword' | 'semantic';

interface AiWorkspace {
  workspaceId: string;
  name: string;
  description: string;
  status: string;
  modelId: string | null;
  spaceIds: string[];
  retrievalConfig: {
    mode: RetrievalMode;
    topK: number;
    rerank: boolean;
    exactMatchPriority: boolean;
    maxContextChars: number;
  };
  behaviorConfig: {
    mode: BehaviorMode;
    systemInstructions: string;
    temperature: number;
    maxOutputTokens: number;
    includeHistoryTurns: number;
  };
}

interface ModelOption {
  modelId: string;
  displayName: string;
  provider: string;
  modelName: string;
  isDefault: boolean;
  isEnabled: boolean;
}

interface SpaceOption {
  spaceId: string;
  name: string;
  status: string;
}

interface ConversationSummary {
  conversationId: string;
  title: string;
  updatedAt: string;
}

interface ValidatedCitation {
  evidenceId: string;
  artifactVersionId: string;
  sourceSha256: string;
  extractionId: string;
  chunkId: string;
  blockIds: string[];
  document: string;
  pageNumber: number | null;
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  verified: true;
  snippet: string;
}

interface GroundedConfidence {
  level: 'supported' | 'limited' | 'insufficient';
  reason: string;
  verifiedCitationCount: number;
  retrievedHitCount: number;
  strippedInvalidCitations: string[];
  abstained: boolean;
}

interface ChatMessage {
  messageId: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string | null;
  modelName?: string | null;
  citations: ValidatedCitation[];
  confidence: GroundedConfidence | null;
  usage?: {
    inputTokens: number | null;
    outputTokens: number | null;
    estimatedCostUsd?: number | null;
  } | null;
  status: string;
  provisional?: boolean;
}

export function AiWorkspaceSection() {
  const [workspaces, setWorkspaces] = useState<AiWorkspace[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [selectedWsId, setSelectedWsId] = useState<string>('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [revokedNotice, setRevokedNotice] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [wsName, setWsName] = useState('');
  const [wsModelId, setWsModelId] = useState('');
  const [wsSpaceIds, setWsSpaceIds] = useState<string[]>([]);
  const [wsBehavior, setWsBehavior] = useState<BehaviorMode>('grounded_only');
  const [wsMode, setWsMode] = useState<RetrievalMode>('hybrid');
  const [wsTopK, setWsTopK] = useState(8);

  // Chat composer
  const [question, setQuestion] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [provisionalText, setProvisionalText] = useState('');
  const [expandedEvidenceId, setExpandedEvidenceId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const activeWorkspace = workspaces.find((w) => w.workspaceId === selectedWsId) ?? null;

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wsRes, modRes, spRes] = await Promise.all([
        apiRequest<{ workspaces: AiWorkspace[] }>('/api/model-intelligence/workspaces'),
        apiRequest<{ models: ModelOption[] }>('/api/model-intelligence/models'),
        apiRequest<{ spaces: SpaceOption[] }>('/api/model-intelligence/spaces'),
      ]);
      const wsList = wsRes.workspaces ?? [];
      setWorkspaces(wsList);
      setModels(modRes.models ?? []);
      setSpaces((spRes.spaces ?? []).filter((s) => s.status !== 'deleted'));
      if (wsList.length > 0 && !selectedWsId) {
        setSelectedWsId(wsList[0].workspaceId);
      }
      const defModel = (modRes.models ?? []).find((m) => m.isDefault) ?? modRes.models?.[0];
      if (defModel && !wsModelId) setWsModelId(defModel.modelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AI Workspaces.');
    } finally {
      setLoading(false);
    }
  }, [selectedWsId, wsModelId]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const loadConversations = useCallback(async (wsId: string) => {
    if (!wsId) {
      setConversations([]);
      return;
    }
    try {
      const res = await apiRequest<{ conversations: ConversationSummary[] }>(
        `/api/model-intelligence/workspaces/${wsId}/conversations`
      );
      setConversations(res.conversations ?? []);
    } catch {
      setConversations([]);
    }
  }, []);

  useEffect(() => {
    setActiveConvId(null);
    setMessages([]);
    setRevokedNotice(0);
    if (selectedWsId) {
      void loadConversations(selectedWsId);
    }
  }, [selectedWsId, loadConversations]);

  const openConversation = async (convId: string) => {
    if (!selectedWsId) return;
    setError(null);
    try {
      const res = await apiRequest<{
        conversation: ConversationSummary;
        messages: ChatMessage[];
        revokedCitationsRemoved: number;
      }>(`/api/model-intelligence/workspaces/${selectedWsId}/conversations/${convId}`);
      setActiveConvId(convId);
      setMessages(res.messages ?? []);
      setRevokedNotice(res.revokedCitationsRemoved ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversation.');
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!selectedWsId) return;
    try {
      await apiRequest(`/api/model-intelligence/workspaces/${selectedWsId}/conversations/${convId}`, {
        method: 'DELETE',
      });
      if (activeConvId === convId) {
        setActiveConvId(null);
        setMessages([]);
      }
      await loadConversations(selectedWsId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete conversation.');
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    setError(null);
    try {
      const res = await apiRequest<{ workspace: AiWorkspace }>('/api/model-intelligence/workspaces', {
        method: 'POST',
        body: {
          name: wsName.trim(),
          modelId: wsModelId || null,
          spaceIds: wsSpaceIds,
          retrievalConfig: { mode: wsMode, topK: wsTopK, rerank: true, exactMatchPriority: true },
          behaviorConfig: { mode: wsBehavior },
        },
      });
      setWsName('');
      setWsSpaceIds([]);
      setShowCreate(false);
      await loadBootstrap();
      setSelectedWsId(res.workspace.workspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create workspace.');
    }
  };

  const handleDeleteWorkspace = async (wsId: string) => {
    try {
      await apiRequest(`/api/model-intelligence/workspaces/${wsId}`, { method: 'DELETE' });
      const next = workspaces.filter((w) => w.workspaceId !== wsId);
      setWorkspaces(next);
      setSelectedWsId(next[0]?.workspaceId ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete workspace.');
    }
  };

  const handleAskStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWsId || !question.trim() || streaming) return;

    const q = question.trim();
    setQuestion('');
    setError(null);
    setProvisionalText('');
    setStreaming(true);

    const tempUserId = `tmp_${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        messageId: tempUserId,
        role: 'user',
        content: q,
        citations: [],
        confidence: null,
        status: 'completed',
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const sess = getApiSessionToken();
      const csrf = getApiCsrfToken();
      if (sess) headers['X-Customer-Session'] = sess;
      if (csrf) headers['X-CSRF-Token'] = csrf;

      const res = await fetch(`/api/model-intelligence/workspaces/${selectedWsId}/chat/stream`, {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          question: q,
          conversationId: activeConvId,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Request failed (HTTP ${res.status}).`);
      }

      if (!res.body) {
        throw new Error('Streaming response body unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          const dataLine = chunk
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine.slice(5).trim());
          if (payload.type === 'meta' && payload.conversationId) {
            setActiveConvId(payload.conversationId);
          } else if (payload.type === 'provisional_delta' && typeof payload.text === 'string') {
            setProvisionalText((prev) => prev + payload.text);
          } else if (payload.type === 'final' && payload.response) {
            const r = payload.response;
            setProvisionalText('');
            setActiveConvId(r.conversationId);
            setMessages((prev) => [
              ...prev,
              {
                messageId: r.assistantMessageId,
                role: 'assistant',
                content: r.answer,
                provider: r.model?.provider ?? null,
                modelName: r.model?.modelName ?? null,
                citations: r.citations ?? [],
                confidence: r.confidence ?? null,
                usage: r.usage
                  ? { ...r.usage, estimatedCostUsd: r.estimatedCostUsd }
                  : null,
                status: r.confidence?.abstained ? 'abstained' : 'completed',
              },
            ]);
            void loadConversations(selectedWsId);
          } else if (payload.type === 'error') {
            setError(payload.error || 'Streaming inference failed.');
            setProvisionalText('');
          }
        }
      }
    } catch (err) {
      if ((err as any)?.name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Unable to send question.');
      }
      setProvisionalText('');
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const toggleSpace = (spaceId: string) => {
    setWsSpaceIds((prev) =>
      prev.includes(spaceId) ? prev.filter((id) => id !== spaceId) : [...prev, spaceId]
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">AI Workspace</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Ask grounded questions across explicitly bound Knowledge Spaces with verified citations and live governance enforcement.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex h-9 items-center gap-2 rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground whitespace-nowrap hover:opacity-90"
        >
          <Plus className="size-3.5" />
          New workspace
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 rounded-none border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateWorkspace}
          className="space-y-4 rounded-none border border-border bg-card p-5"
        >
          <h2 className="text-sm font-semibold text-foreground">Create AI Workspace</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Workspace name</span>
              <input
                type="text"
                required
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                placeholder="Finance Policy Analyst"
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
              />
            </label>
            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Model connection</span>
              <select
                value={wsModelId}
                onChange={(e) => setWsModelId(e.target.value)}
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
              >
                <option value="">Use tenant default model</option>
                {models.map((m) => (
                  <option key={m.modelId} value={m.modelId}>
                    {m.displayName} ({m.provider}/{m.modelName})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-xs">
              <span className="text-muted-foreground">Grounding behavior</span>
              <select
                value={wsBehavior}
                onChange={(e) => setWsBehavior(e.target.value as BehaviorMode)}
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
              >
                <option value="grounded_only">Grounded only (default)</option>
                <option value="abstain_if_insufficient">Abstain if insufficient</option>
                <option value="hybrid_labeled">Hybrid (label general knowledge)</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5 text-xs">
                <span className="text-muted-foreground">Retrieval mode</span>
                <select
                  value={wsMode}
                  onChange={(e) => setWsMode(e.target.value as RetrievalMode)}
                  className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
                >
                  <option value="hybrid">Hybrid</option>
                  <option value="keyword">Keyword (BM25)</option>
                  <option value="semantic">Semantic</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs">
                <span className="text-muted-foreground">Top K excerpts</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={wsTopK}
                  onChange={(e) => setWsTopK(Number(e.target.value) || 8)}
                  className="h-9 w-full rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <span className="text-muted-foreground">Authorized Knowledge Spaces</span>
            {spaces.length === 0 ? (
              <p className="text-muted-foreground">
                No Knowledge Spaces exist yet. Create one in Knowledge Spaces first.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {spaces.map((sp) => (
                  <label
                    key={sp.spaceId}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-2 rounded-none border px-3 py-1.5 text-xs',
                      wsSpaceIds.includes(sp.spaceId)
                        ? 'border-primary bg-primary/10 text-foreground'
                        : 'border-border bg-background text-muted-foreground'
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={wsSpaceIds.includes(sp.spaceId)}
                      onChange={() => toggleSpace(sp.spaceId)}
                    />
                    {sp.name}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="h-9 px-3 text-xs text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap"
            >
              Create workspace
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-none border border-border bg-card p-10 text-center text-xs text-muted-foreground">
          Loading AI Workspaces...
        </div>
      ) : workspaces.length === 0 ? (
        <div className="rounded-none border border-border bg-card p-12 text-center">
          <MessageSquare className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">No AI Workspaces configured</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Create a workspace to bind your connected model to specific Knowledge Spaces.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          {/* Sidebar: workspace switcher & conversations */}
          <div className="space-y-4">
            <div className="rounded-none border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Workspace
                </span>
                {activeWorkspace && (
                  <button
                    type="button"
                    aria-label="Delete workspace"
                    onClick={() => void handleDeleteWorkspace(activeWorkspace.workspaceId)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
              <select
                value={selectedWsId}
                onChange={(e) => setSelectedWsId(e.target.value)}
                className="h-9 w-full rounded-none border border-border bg-background px-2.5 text-xs text-foreground"
              >
                {workspaces.map((w) => (
                  <option key={w.workspaceId} value={w.workspaceId}>
                    {w.name}
                  </option>
                ))}
              </select>
              {activeWorkspace && (
                <div className="space-y-1 pt-1 text-[11px] text-muted-foreground">
                  <div>
                    Spaces: <span className="font-mono text-foreground">{activeWorkspace.spaceIds.length}</span>
                    {' · '}
                    Mode: <span className="font-mono text-foreground">{activeWorkspace.retrievalConfig.mode}</span>
                  </div>
                  <div>
                    Policy:{' '}
                    <span className="font-mono text-foreground">
                      {activeWorkspace.behaviorConfig.mode}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-none border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Conversations
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveConvId(null);
                    setMessages([]);
                    setRevokedNotice(0);
                  }}
                  className="text-xs text-primary hover:underline"
                >
                  New
                </button>
              </div>
              {conversations.length === 0 ? (
                <p className="py-3 text-xs text-muted-foreground">No saved threads yet.</p>
              ) : (
                <div className="space-y-1">
                  {conversations.map((c) => (
                    <div
                      key={c.conversationId}
                      className={cn(
                        'group flex items-center justify-between rounded-none px-2 py-1.5 text-xs',
                        activeConvId === c.conversationId
                          ? 'bg-primary/10 text-foreground'
                          : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void openConversation(c.conversationId)}
                        className="min-w-0 flex-1 truncate text-left"
                      >
                        {c.title}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={() => void handleDeleteConversation(c.conversationId)}
                        className="ml-1 opacity-0 group-hover:opacity-100 hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Main chat area */}
          <div className="flex min-h-[540px] flex-col rounded-none border border-border bg-card">
            {revokedNotice > 0 && (
              <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                {revokedNotice} historical citation(s) were removed during live re-authorization because access changed or documents were excluded.
              </div>
            )}

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {messages.length === 0 && !provisionalText && (
                <div className="flex h-full flex-col items-center justify-center py-16 text-center">
                  <ShieldCheck className="size-6 text-muted-foreground" />
                  <p className="mt-2 text-sm font-medium text-foreground">
                    Ask a grounded question
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Answers retrieve only authorized excerpts from this workspace&apos;s Knowledge Spaces and verify every citation ID server-side.
                  </p>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.messageId}
                  className={cn(
                    'rounded-none border p-3.5 text-sm',
                    m.role === 'user'
                      ? 'ml-auto max-w-[85%] border-primary/30 bg-primary/10 text-foreground'
                      : 'border-border bg-background text-foreground'
                  )}
                >
                  <div className="whitespace-pre-wrap leading-relaxed">{m.content}</div>

                  {m.role === 'assistant' && m.confidence && (
                    <div className="mt-3 space-y-2 border-t border-border pt-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 font-medium',
                            m.confidence.level === 'supported'
                              ? 'text-emerald-400'
                              : m.confidence.level === 'limited'
                                ? 'text-amber-300'
                                : 'text-muted-foreground'
                          )}
                        >
                          <CheckCircle2 className="size-3.5" />
                          {m.confidence.level}
                        </span>
                        <span>{m.confidence.reason}</span>
                        {m.provider && m.modelName && (
                          <span className="font-mono">
                            {m.provider}/{m.modelName}
                          </span>
                        )}
                        {m.usage && (m.usage.inputTokens !== null || m.usage.outputTokens !== null) && (
                          <span className="font-mono tabular-nums">
                            {m.usage.inputTokens ?? 0} in / {m.usage.outputTokens ?? 0} out tok
                          </span>
                        )}
                      </div>

                      {m.citations.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Verified citations ({m.citations.length})
                          </div>
                          {m.citations.map((cit) => {
                            const expanded = expandedEvidenceId === `${m.messageId}:${cit.evidenceId}`;
                            return (
                              <div
                                key={cit.evidenceId}
                                className="rounded-none border border-border bg-card"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedEvidenceId(
                                      expanded ? null : `${m.messageId}:${cit.evidenceId}`
                                    )
                                  }
                                  className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-muted/40"
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    {expanded ? (
                                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                                    ) : (
                                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                                    )}
                                    <span className="font-mono text-[11px] text-primary">
                                      [{cit.evidenceId}]
                                    </span>
                                    <span className="truncate font-medium text-foreground">
                                      {cit.document}
                                    </span>
                                    {cit.pageNumber !== null && (
                                      <span className="font-mono text-[11px] text-muted-foreground">
                                        p.{cit.pageNumber}
                                      </span>
                                    )}
                                    {cit.governanceRepresentation === 'redacted' && (
                                      <span className="font-mono text-[11px] text-amber-300">
                                        redacted
                                      </span>
                                    )}
                                    {cit.isTrainingBlocked && (
                                      <span className="font-mono text-[11px] text-amber-300">
                                        training-blocked
                                      </span>
                                    )}
                                  </span>
                                </button>
                                {expanded && (
                                  <div className="space-y-1.5 border-t border-border px-3 py-2 text-xs text-muted-foreground">
                                    <p className="whitespace-pre-wrap text-foreground">
                                      {cit.snippet}
                                    </p>
                                    <div className="font-mono text-[10px]">
                                      chunk: {cit.chunkId} · extraction: {cit.extractionId} · sha:{' '}
                                      {cit.sourceSha256.slice(0, 12)}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {provisionalText && (
                <div className="rounded-none border border-dashed border-amber-500/40 bg-background p-3.5 text-sm">
                  <div className="mb-1.5 font-mono text-[11px] text-amber-300">
                    Provisional stream — verifying citations on completion...
                  </div>
                  <div className="whitespace-pre-wrap leading-relaxed text-foreground">
                    {provisionalText}
                  </div>
                </div>
              )}
            </div>

            <form
              onSubmit={handleAskStream}
              className="flex items-center gap-2 border-t border-border p-3"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={streaming}
                placeholder="Ask a question about your authorized Knowledge Spaces..."
                className="h-10 flex-1 rounded-none border border-border bg-background px-3 text-sm text-foreground disabled:opacity-60"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-none border border-border bg-background px-3 text-xs font-medium text-foreground whitespace-nowrap"
                >
                  <Square className="size-3.5" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!question.trim()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground whitespace-nowrap disabled:opacity-50"
                >
                  <Send className="size-3.5" />
                  Ask
                </button>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
