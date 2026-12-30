import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Compass,
  Copy,
  ExternalLink,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { Button } from '@/src/components/ui/button';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type { ApiKeySummary, ConsoleSectionId, ProjectSummary, RequestListItem } from '@/src/components/dashboard/types';

interface McpSectionProps {
  projects: ProjectSummary[];
  selectedProjectId: string;
  onInspectRequest?: (requestId: string) => void;
  onNavigateSection?: (sectionId: ConsoleSectionId) => void;
}

interface McpToolSpec {
  name: string;
  description: string;
  category: 'retrieval' | 'extraction' | 'intelligence' | 'temporal' | 'trace';
  parameters: Array<{
    name: string;
    type: string;
    required: boolean;
    default?: string;
    options?: string[];
    description: string;
  }>;
  sampleArgs: Record<string, unknown>;
}

const MCP_TOOLS: McpToolSpec[] = [
  {
    name: 'retrieve_url',
    description:
      'Retrieve live web content through OriginZero multi-tier pipeline (GHOST cache -> LITE direct HTTP -> EDGE evaluation -> LIVE browser escalation). Returns extracted markdown, HTTP status, and cache/routing metadata.',
    category: 'retrieval',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target http:// or https:// URL to retrieve' },
      {
        name: 'mode',
        type: 'string',
        required: false,
        default: 'auto',
        options: ['auto', 'lite', 'live'],
        description: 'Retrieval mode: auto (pipeline managed), lite (HTTP only), or live (browser fallback enabled)',
      },
      {
        name: 'freshness',
        type: 'string',
        required: false,
        default: 'auto',
        options: ['auto', '1h', '1d', '7d'],
        description: 'Freshness policy: auto, 1h (forces max_freshness), 1d, or 7d',
      },
      {
        name: 'include_metadata',
        type: 'boolean',
        required: false,
        default: 'false',
        description: 'Include pipeline routing decisions and trace steps in result',
      },
    ],
    sampleArgs: {
      url: 'https://news.ycombinator.com',
      mode: 'auto',
      freshness: 'auto',
      include_metadata: true,
    },
  },
  {
    name: 'extract_content',
    description:
      'Extract readable website content, title, and clean markdown from a URL.',
    category: 'extraction',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target http:// or https:// URL to extract content from' },
      {
        name: 'include_links',
        type: 'boolean',
        required: false,
        default: 'false',
        description: 'Include discovered hyperlinks in the response',
      },
      {
        name: 'include_metadata',
        type: 'boolean',
        required: false,
        default: 'false',
        description: 'Include structured metadata and quality scores',
      },
    ],
    sampleArgs: {
      url: 'https://example.com',
      include_links: false,
      include_metadata: true,
    },
  },
  {
    name: 'extract_structured_data',
    description:
      'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
    category: 'extraction',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target http:// or https:// URL to inspect for structured data' },
      {
        name: 'format',
        type: 'string',
        required: false,
        default: 'auto',
        options: ['auto', 'jsonld', 'metadata'],
        description: 'Desired structured data format: auto, jsonld, or metadata',
      },
    ],
    sampleArgs: {
      url: 'https://github.com',
      format: 'auto',
    },
  },
  {
    name: 'check_freshness',
    description:
      'Inspect cache status, age, HTTP Last-Modified, ETag headers, and historical change frequency for a target URL before initiating an expensive retrieval.',
    category: 'intelligence',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target URL to check freshness profile for' },
    ],
    sampleArgs: {
      url: 'https://news.ycombinator.com',
    },
  },
  {
    name: 'inspect_source',
    description:
      'Query the Source Intelligence Registry (SIR) for a domain or hostname. Returns observed capability profile, historical reliability, bot challenge frequency, and recommended retrieval tier.',
    category: 'intelligence',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target domain or URL (e.g. example.com or https://example.com)' },
    ],
    sampleArgs: {
      url: 'https://github.com',
    },
  },
  {
    name: 'get_retrieval_trace',
    description:
      'Fetch deep execution trace and step-by-step decision telemetry for a specific OriginZero retrieval request ID (oz_...). Scoped to your organization.',
    category: 'trace',
    parameters: [
      { name: 'request_id', type: 'string', required: true, description: 'OriginZero request ID (e.g. oz_...)' },
    ],
    sampleArgs: {
      request_id: 'oz_sample_request_id',
    },
  },
  {
    name: 'temporal_get_history',
    description:
      'List immutable historical snapshots captured for a URL (or workspace) in OriginZero Temporal Intelligence.',
    category: 'temporal',
    parameters: [
      { name: 'url', type: 'string', required: false, description: 'Optional target URL to filter snapshot history' },
      { name: 'limit', type: 'number', required: false, default: '20', description: 'Maximum snapshots to return (1-100)' },
    ],
    sampleArgs: {
      limit: 20,
    },
  },
  {
    name: 'temporal_compare_versions',
    description:
      'Deterministically compare two historical snapshot versions (or the latest two snapshots for a URL) with exact evidence and observation intervals.',
    category: 'temporal',
    parameters: [
      { name: 'previous_snapshot_id', type: 'string', required: false, description: 'Earlier snapshot ID (snp_...)' },
      { name: 'current_snapshot_id', type: 'string', required: false, description: 'Newer snapshot ID (snp_...)' },
      { name: 'url', type: 'string', required: false, description: 'Optional URL to compare the latest two snapshots' },
      { name: 'format', type: 'string', required: false, default: 'json', options: ['json', 'markdown'], description: 'Output format: json or markdown' },
    ],
    sampleArgs: {
      url: 'https://example.com',
      format: 'json',
    },
  },
  {
    name: 'temporal_get_changes',
    description:
      'Query evidence-backed historical website changes filtered by URL, severity, or change type.',
    category: 'temporal',
    parameters: [
      { name: 'url', type: 'string', required: false, description: 'Optional target URL filter' },
      {
        name: 'severity',
        type: 'string',
        required: false,
        options: ['critical', 'high', 'medium', 'low', 'insignificant'],
        description: 'Optional severity filter',
      },
      { name: 'change_type', type: 'string', required: false, description: 'Optional change type (e.g., pricing_changed)' },
      { name: 'limit', type: 'number', required: false, default: '25', description: 'Maximum change records to return (1-100)' },
    ],
    sampleArgs: {
      limit: 25,
    },
  },
  {
    name: 'temporal_monitor_url',
    description:
      'Register or update a monitored URL for periodic OriginZero Temporal Intelligence snapshots while respecting robots.txt and rate limits.',
    category: 'temporal',
    parameters: [
      { name: 'url', type: 'string', required: true, description: 'Target URL to monitor (http:// or https://)' },
      { name: 'label', type: 'string', required: false, description: 'Optional human-readable label' },
      { name: 'interval_seconds', type: 'number', required: false, default: '3600', description: 'Check interval in seconds (60-2592000)' },
      {
        name: 'notify_on_severity',
        type: 'string',
        required: false,
        default: 'medium',
        options: ['critical', 'high', 'medium', 'low', 'insignificant'],
        description: 'Minimum severity threshold for change alerts',
      },
      { name: 'capture_immediately', type: 'boolean', required: false, default: 'true', description: 'Capture an initial baseline snapshot now' },
    ],
    sampleArgs: {
      url: 'https://example.com',
      interval_seconds: 3600,
      notify_on_severity: 'medium',
      capture_immediately: true,
    },
  },
  {
    name: 'temporal_get_snapshot',
    description:
      'Retrieve full immutable details, hashes, metadata, and extracted content for a specific Temporal snapshot ID.',
    category: 'temporal',
    parameters: [
      { name: 'snapshot_id', type: 'string', required: true, description: 'OriginZero snapshot ID (snp_...)' },
    ],
    sampleArgs: {
      snapshot_id: 'snp_sample_id',
    },
  },
];

export function McpSection({
  projects,
  selectedProjectId,
  onInspectRequest,
  onNavigateSection,
}: McpSectionProps) {
  const [activeTab, setActiveTab] = useState<'setup' | 'tools' | 'playground' | 'activity' | 'guides'>('setup');
  const [clientTab, setClientTab] = useState<'claude' | 'cursor' | 'curl' | 'typescript'>('claude');

  // Status & Key state
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [selectedKeyId, setSelectedKeyId] = useState<string>('');
  const [customKeyText, setCustomKeyText] = useState<string>('');
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [serverStatus, setServerStatus] = useState<{
    status: string;
    protocolVersion: string;
    transport: string;
    toolsCount: number;
    activeSessions: number;
  }>({
    status: 'operational',
    protocolVersion: '2024-11-05',
    transport: 'Streamable HTTP',
    toolsCount: MCP_TOOLS.length,
    activeSessions: 0,
  });

  // Playground state
  const [selectedTool, setSelectedTool] = useState<string>('retrieve_url');
  const [playgroundArgs, setPlaygroundArgs] = useState<Record<string, any>>(
    MCP_TOOLS[0].sampleArgs
  );
  const [playgroundProjectId, setPlaygroundProjectId] = useState<string>(selectedProjectId || '');
  const [rawArgsJson, setRawArgsJson] = useState<string>(() =>
    JSON.stringify(MCP_TOOLS[0].sampleArgs, null, 2)
  );
  const [useRawJson, setUseRawJson] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [playgroundError, setPlaygroundError] = useState<string | null>(null);
  const [playgroundResult, setPlaygroundResult] = useState<any>(null);
  const [resultTab, setResultTab] = useState<'preview' | 'json' | 'metadata'>('preview');

  // Activity list state
  const [recentHistory, setRecentHistory] = useState<RequestListItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // New Key creation modal state
  const [showCreateKeyModal, setShowCreateKeyModal] = useState(false);
  const [newKeyLabel, setNewKeyLabel] = useState('MCP Desktop Client');
  const [newKeyProjectId, setNewKeyProjectId] = useState<string>(
    selectedProjectId || projects[0]?.projectId || ''
  );
  const [newKeyEnvironment, setNewKeyEnvironment] = useState<'development' | 'production'>('production');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [createKeyBusy, setCreateKeyBusy] = useState(false);
  const [createKeyError, setCreateKeyError] = useState<string | null>(null);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';
  const mcpEndpointUrl = `${originUrl}/mcp`;

  useEffect(() => {
    setPlaygroundProjectId(selectedProjectId || '');
  }, [selectedProjectId]);

  useEffect(() => {
    const preferred = selectedProjectId || projects[0]?.projectId || '';
    setNewKeyProjectId((prev) => {
      if (prev && projects.some((p) => p.projectId === prev)) return prev;
      return preferred;
    });
  }, [selectedProjectId, projects]);

  useEffect(() => {
    const matched = projects.find((p) => p.projectId === newKeyProjectId);
    if (matched) {
      setNewKeyEnvironment(matched.environment);
    }
  }, [newKeyProjectId, projects]);

  useEffect(() => {
    if (!showCreateKeyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowCreateKeyModal(false);
        setCreatedSecret(null);
        setCreateKeyError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCreateKeyModal]);

  // Load server status & active keys
  const loadKeysAndStatus = useCallback(async () => {
    try {
      const [keysRes, statusRes] = await Promise.all([
        apiRequest<{ keys: ApiKeySummary[] }>('/api/keys').catch(() => ({ keys: [] })),
        apiRequest<any>('/api/mcp/status').catch(() => null),
      ]);
      const activeKeys = (keysRes.keys || []).filter((k) => !k.revokedAt);
      setKeys(activeKeys);
      setSelectedKeyId((prev) => {
        if (prev && activeKeys.some((k) => k.keyId === prev)) return prev;
        return activeKeys[0]?.keyId || '';
      });
      if (statusRes) {
        const transportLabel =
          statusRes.transport === 'streamable_http'
            ? 'Streamable HTTP'
            : statusRes.transport || 'Streamable HTTP';
        setServerStatus({
          status: statusRes.status || 'operational',
          protocolVersion: statusRes.protocolVersion || '2024-11-05',
          transport: transportLabel,
          toolsCount: statusRes.tools?.length || statusRes.toolsCount || MCP_TOOLS.length,
          activeSessions: statusRes.activeSessions ?? 0,
        });
      }
    } catch {}
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const qs = selectedProjectId
        ? `?limit=15&projectId=${encodeURIComponent(selectedProjectId)}`
        : '?limit=15';
      const res = await apiRequest<{ items: RequestListItem[] }>(`/api/requests${qs}`);
      setRecentHistory(res.items || []);
    } catch {
      setRecentHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadKeysAndStatus();
  }, [loadKeysAndStatus]);

  useEffect(() => {
    if (activeTab === 'activity') {
      void loadHistory();
    }
  }, [activeTab, loadHistory]);

  // Determine current active key text for snippets
  const activeKeySummary = keys.find((k) => k.keyId === selectedKeyId);
  const keyDisplay = customKeyText.trim()
    ? customKeyText.trim()
    : activeKeySummary
    ? `${(activeKeySummary.keyPrefix || 'oz_live_').replace(/\.+$/, '')}••••••••••••••••`
    : 'YOUR_ORIGINZERO_API_KEY';

  // Config JSON strings
  const claudeDesktopConfig = JSON.stringify(
    {
      mcpServers: {
        originzero: {
          url: mcpEndpointUrl,
          headers: {
            Authorization: `Bearer ${keyDisplay}`,
          },
        },
      },
    },
    null,
    2
  );

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        originzero: {
          url: mcpEndpointUrl,
          headers: {
            Authorization: `Bearer ${keyDisplay}`,
          },
        },
      },
    },
    null,
    2
  );

  const curlInitialize = `curl -X POST "${mcpEndpointUrl}" \\
  -H "Authorization: Bearer ${keyDisplay}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2024-11-05",
      "capabilities": {},
      "clientInfo": {
        "name": "custom-agent",
        "version": "1.0.0"
      }
    }
  }'`;

  const curlToolCall = `curl -X POST "${mcpEndpointUrl}" \\
  -H "Authorization: Bearer ${keyDisplay}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "retrieve_url",
      "arguments": {
        "url": "https://news.ycombinator.com",
        "freshness": "auto"
      }
    }
  }'`;

  const typescriptSnippet = `import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(
  new URL("${mcpEndpointUrl}"),
  {
    requestInit: {
      headers: {
        Authorization: "Bearer ${keyDisplay}",
      },
    },
  }
);

const client = new Client({
  name: "ai-agent",
  version: "1.0.0",
});

await client.connect(transport);

// List available OriginZero tools
const { tools } = await client.listTools();
console.log("Connected tools:", tools.map(t => t.name));

// Call live web retrieval tool
const result = await client.callTool({
  name: "retrieve_url",
  arguments: {
    url: "https://example.com",
    mode: "auto",
  },
});
console.log(result.content[0].text);`;

  const copyToClipboard = async (text: string, setter: (val: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 2000);
    } catch {
      setter(false);
    }
  };

  const handleToggleRawJson = (checked: boolean) => {
    setPlaygroundError(null);
    if (checked) {
      setRawArgsJson(JSON.stringify(playgroundArgs, null, 2));
      setUseRawJson(true);
      return;
    }
    try {
      const parsed = JSON.parse(rawArgsJson || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        setPlaygroundArgs(parsed as Record<string, unknown>);
      }
      setUseRawJson(false);
    } catch {
      setPlaygroundError('Fix invalid JSON syntax before switching back to form fields.');
    }
  };

  const handleSelectToolForPlayground = (toolSpec: McpToolSpec) => {
    setSelectedTool(toolSpec.name);
    setPlaygroundArgs(toolSpec.sampleArgs);
    setRawArgsJson(JSON.stringify(toolSpec.sampleArgs, null, 2));
    setPlaygroundError(null);
    setPlaygroundResult(null);
    setActiveTab('playground');
  };

  const handleToolChange = (toolName: string) => {
    setSelectedTool(toolName);
    setPlaygroundError(null);
    setPlaygroundResult(null);
    const spec = MCP_TOOLS.find((t) => t.name === toolName);
    if (spec) {
      setPlaygroundArgs(spec.sampleArgs);
      setRawArgsJson(JSON.stringify(spec.sampleArgs, null, 2));
    }
  };

  const handleExecutePlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    setExecuting(true);
    setPlaygroundError(null);
    setPlaygroundResult(null);

    let parsedArgs = playgroundArgs;
    if (useRawJson) {
      try {
        parsedArgs = JSON.parse(rawArgsJson || '{}');
      } catch {
        setPlaygroundError('Invalid JSON arguments in raw editor.');
        setExecuting(false);
        return;
      }
    }

    try {
      const res = await apiRequest<any>('/api/mcp/test', {
        method: 'POST',
        body: {
          toolName: selectedTool,
          arguments: parsedArgs,
          projectId: playgroundProjectId || undefined,
        },
      });
      setPlaygroundResult(res);
      setResultTab('preview');
    } catch (err: any) {
      setPlaygroundError(err.message || 'Tool execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  const handleCreateNewMcpKey = async () => {
    setCreateKeyBusy(true);
    setCreateKeyError(null);
    try {
      const res = await apiRequest<{
        apiKey: string;
        keyId: string;
        keyPrefix: string;
        environment: 'development' | 'production';
      }>('/api/keys', {
        method: 'POST',
        body: {
          label: newKeyLabel.trim() || 'MCP Desktop Client',
          projectId: newKeyProjectId || undefined,
          environment: newKeyEnvironment,
        },
      });
      if (res.keyId) {
        setSelectedKeyId(res.keyId);
      }
      setCreatedSecret(res.apiKey);
      setCustomKeyText(res.apiKey);
      await loadKeysAndStatus();
    } catch (err: any) {
      setCreateKeyError(err.message || 'Failed to create API key.');
    } finally {
      setCreateKeyBusy(false);
    }
  };

  const currentToolSpec = MCP_TOOLS.find((t) => t.name === selectedTool) || MCP_TOOLS[0];

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-none border border-oz-white/15 bg-oz-ink text-indigo-400">
              <Bot className="size-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-foreground">
                Model Context Protocol (MCP)
              </h1>
              <p className="font-mono text-xs text-muted-foreground">
                Standardized agent protocol interface for Claude Desktop, Cursor, and autonomous web agents.
              </p>
            </div>
          </div>
        </div>

        {/* Quick Endpoint Copy */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 rounded-none border border-border bg-card px-3 py-1.5 font-mono text-xs text-foreground shadow-subtle">
            <span className="size-2 rounded-full bg-emerald-500" />
            <span className="font-semibold text-emerald-700">POST</span>
            <span className="truncate max-w-[200px] text-muted-foreground">{mcpEndpointUrl}</span>
            <button
              type="button"
              onClick={() => copyToClipboard(mcpEndpointUrl, setCopiedEndpoint)}
              className="ml-1 text-muted-foreground hover:text-foreground cursor-pointer"
              title="Copy MCP Endpoint"
            >
              {copiedEndpoint ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-2 divide-y sm:grid-cols-4 sm:divide-y-0 sm:divide-x divide-border overflow-hidden rounded-none border border-border bg-card shadow-card">
        <div className="p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Status</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="size-2 rounded-full bg-emerald-500" />
            <span className="text-sm font-semibold text-foreground capitalize">
              {serverStatus.status}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            Ready · {serverStatus.activeSessions} active sessions
          </div>
        </div>

        <div className="p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Protocol Spec</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
            {serverStatus.protocolVersion}
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">{serverStatus.transport}</div>
        </div>

        <div className="p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Registered Tools</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
            {serverStatus.toolsCount} Active Tools
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">GHOST, LITE, EDGE, LIVE, TEMPORAL</div>
        </div>

        <div className="p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Resources & Prompts</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
            2 Resources / 1 Prompt
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">originzero:// capabilities</div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex border-b border-border gap-2 overflow-x-auto">
        {[
          { id: 'setup', label: 'Connection Setup', icon: Terminal },
          { id: 'tools', label: `Tools Catalog (${MCP_TOOLS.length})`, icon: Layers },
          { id: 'playground', label: 'MCP Playground', icon: Play },
          { id: 'activity', label: 'Recent Activity', icon: Clock },
          { id: 'guides', label: 'Protocol Guides', icon: Compass },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={cn(
                'flex items-center gap-2 border-b-2 px-4 py-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                active
                  ? 'border-brand-accent text-brand-accent font-semibold'
                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
              )}
            >
              <Icon className="size-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONNECTION SETUP */}
      {activeTab === 'setup' && (
        <div className="space-y-6">
          {/* Key Injector Selector */}
          <div className="rounded-none border border-border bg-card p-4 shadow-card">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-xs font-semibold text-foreground">Active API Key Selection</div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  Select an existing key to show its prefix in the snippets below. Stored keys are never revealed, so paste the full plaintext key (shown once when minted) to get copy-ready configs.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {keys.length > 0 ? (
                  <select
                    aria-label="Select API Key"
                    value={selectedKeyId}
                    onChange={(e) => {
                      setSelectedKeyId(e.target.value);
                      setCustomKeyText('');
                    }}
                    className="h-9 rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
                  >
                    {keys.map((k) => (
                      <option key={k.keyId} value={k.keyId}>
                        {k.label} ({k.keyPrefix || 'key'})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="font-mono text-xs text-amber-700">No active keys found</span>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCreatedSecret(null);
                    setCreateKeyError(null);
                    setNewKeyLabel('MCP Desktop Client');
                    setShowCreateKeyModal(true);
                  }}
                  className="rounded-none border-brand-accent/40 text-xs font-medium text-brand-accent hover:bg-indigo-50/70 cursor-pointer"
                >
                  <Plus className="mr-1 size-3.5" />
                  Generate MCP Key
                </Button>
              </div>
            </div>

            {/* Custom Key Paste Option */}
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <span className="font-mono text-[11px] text-muted-foreground">Or paste plaintext key:</span>
              <input
                type="text"
                placeholder="oz_live_..."
                value={customKeyText}
                onChange={(e) => setCustomKeyText(e.target.value)}
                className="h-8 w-64 rounded-none border border-border bg-secondary/40 px-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:bg-card focus:outline-none"
              />
              {customKeyText && (
                <button
                  type="button"
                  onClick={() => setCustomKeyText('')}
                  className="font-mono text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Client Selection Sub-Tabs */}
          <div className="overflow-hidden rounded-none border border-border bg-card shadow-card">
            <div className="flex overflow-x-auto border-b border-border bg-secondary/60 px-4">
              {[
                { id: 'claude', label: 'Claude Desktop' },
                { id: 'cursor', label: 'Cursor IDE' },
                { id: 'curl', label: 'Direct cURL / HTTP' },
                { id: 'typescript', label: 'TypeScript SDK' },
              ].map((client) => (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => setClientTab(client.id as any)}
                  className={cn(
                    'border-b-2 px-4 py-3 text-xs font-medium transition-colors cursor-pointer',
                    clientTab === client.id
                      ? 'border-brand-accent text-brand-accent font-semibold bg-card'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  )}
                >
                  {client.label}
                </button>
              ))}
            </div>

            <div className="p-6 space-y-4">
              {clientTab === 'claude' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-sm font-semibold text-foreground">
                        Claude Desktop Configuration
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Paste this block into your Claude Desktop configuration file to grant Claude web browsing capabilities.
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyToClipboard(claudeDesktopConfig, setCopiedConfig)}
                      className="rounded-none border-border text-xs font-mono cursor-pointer"
                    >
                      {copiedConfig ? (
                        <>
                          <Check className="mr-1.5 size-3.5 text-emerald-600" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1.5 size-3.5" />
                          Copy Config JSON
                        </>
                      )}
                    </Button>
                  </div>

                  {/* Code block */}
                  <div className="relative rounded-none border border-oz-white/15 bg-oz-ink p-4 text-slate-100">
                    <pre className="font-mono text-xs overflow-x-auto text-slate-100">{claudeDesktopConfig}</pre>
                  </div>

                  {/* File paths card */}
                  <div className="rounded-none bg-secondary/65 p-4 space-y-2">
                    <div className="font-mono text-[11px] font-semibold text-foreground uppercase tracking-wider">
                      Configuration File Locations
                    </div>
                    <div className="space-y-1.5 font-mono text-xs text-muted-foreground">
                      <div className="flex items-start gap-2">
                        <span className="font-semibold text-foreground min-w-[70px]">macOS:</span>
                        <code className="bg-card px-2 py-0.5 rounded-none text-foreground break-all select-all">
                          ~/Library/Application Support/Claude/claude_desktop_config.json
                        </code>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="font-semibold text-foreground min-w-[70px]">Windows:</span>
                        <code className="bg-card px-2 py-0.5 rounded-none text-foreground break-all select-all">
                          %APPDATA%\Claude\claude_desktop_config.json
                        </code>
                      </div>
                    </div>
                    <div className="pt-2 text-[11px] text-muted-foreground">
                      After editing, completely restart Claude Desktop. The hammer icon in the bottom-right of chat will display all {MCP_TOOLS.length} OriginZero tools.
                    </div>
                  </div>
                </div>
              )}

              {clientTab === 'cursor' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-sm font-semibold text-foreground">Cursor IDE Configuration</div>
                      <div className="text-xs text-muted-foreground">
                        Add OriginZero to your project root under <code className="font-mono">.cursor/mcp.json</code> or through Cursor Settings → Features → MCP.
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyToClipboard(cursorConfig, setCopiedConfig)}
                      className="rounded-none border-border text-xs font-mono cursor-pointer"
                    >
                      {copiedConfig ? (
                        <>
                          <Check className="mr-1.5 size-3.5 text-emerald-600" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1.5 size-3.5" />
                          Copy Config JSON
                        </>
                      )}
                    </Button>
                  </div>

                  <div className="relative rounded-none border border-oz-white/15 bg-oz-ink p-4 text-slate-100">
                    <pre className="font-mono text-xs overflow-x-auto text-slate-100">{cursorConfig}</pre>
                  </div>

                  <div className="rounded-none bg-secondary/65 p-4 space-y-2">
                    <div className="font-mono text-[11px] font-semibold text-foreground uppercase tracking-wider">
                      Quick Setup Steps
                    </div>
                    <ol className="list-decimal pl-5 space-y-1 text-xs text-muted-foreground">
                      <li>
                        Create file <code className="font-mono text-foreground">.cursor/mcp.json</code> in your project repository root.
                      </li>
                      <li>Paste the configuration above.</li>
                      <li>In Cursor, open Composer or Agent chat and type <code className="font-mono text-foreground">@originzero</code> or instruct Cursor to search the web using OriginZero tools.</li>
                    </ol>
                  </div>
                </div>
              )}

              {clientTab === 'curl' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-foreground">Direct Streamable HTTP / cURL</div>
                    <div className="text-xs text-muted-foreground">
                      The OriginZero MCP server communicates over Streamable HTTP (POST /mcp) with SSE support.
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-xs font-semibold text-foreground mb-1.5">
                      1. Session Initialization Request
                    </div>
                    <div className="relative rounded-none border border-oz-white/15 bg-oz-ink p-4 text-slate-100">
                      <pre className="font-mono text-xs overflow-x-auto text-slate-100">{curlInitialize}</pre>
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-xs font-semibold text-foreground mb-1.5">
                      2. Tool Invocation Request (tools/call)
                    </div>
                    <div className="relative rounded-none border border-oz-white/15 bg-oz-ink p-4 text-slate-100">
                      <pre className="font-mono text-xs overflow-x-auto text-slate-100">{curlToolCall}</pre>
                    </div>
                  </div>
                </div>
              )}

              {clientTab === 'typescript' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-foreground">TypeScript SDK Integration</div>
                    <div className="text-xs text-muted-foreground">
                      Connect from Node.js, Next.js, or Bun using the official <code className="font-mono">@modelcontextprotocol/sdk</code> package.
                    </div>
                  </div>

                  <div className="relative rounded-none border border-oz-white/15 bg-oz-ink p-4 text-slate-100">
                    <pre className="font-mono text-xs overflow-x-auto text-slate-100">{typescriptSnippet}</pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TOOLS CATALOG */}
      {activeTab === 'tools' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm font-semibold text-foreground">OriginZero MCP Tools Specification</div>
              <div className="text-xs text-muted-foreground">
                All tools are registered on the Streamable HTTP endpoint and enforce organization tenant isolation and rate limits.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {MCP_TOOLS.map((tool) => (
              <div
                key={tool.name}
                className="rounded-none border border-border bg-card p-5 space-y-4 shadow-card"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-foreground">{tool.name}</span>
                      <span
                        className={cn(
                          'rounded-none px-2 py-0.5 font-mono text-[10px] uppercase font-semibold',
                          tool.category === 'retrieval' && 'bg-indigo-50 text-indigo-700 border border-indigo-200',
                          tool.category === 'extraction' && 'bg-violet-50 text-violet-700 border border-violet-200',
                          tool.category === 'intelligence' && 'bg-amber-50 text-amber-700 border border-amber-200',
                          tool.category === 'temporal' && 'bg-emerald-50 text-emerald-700 border border-emerald-200',
                          tool.category === 'trace' && 'bg-secondary text-foreground border border-border'
                        )}
                      >
                        {tool.category}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{tool.description}</p>
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSelectToolForPlayground(tool)}
                    className="shrink-0 rounded-none border-brand-accent/40 text-xs text-brand-accent hover:bg-indigo-50/70 cursor-pointer"
                  >
                    <Play className="mr-1.5 size-3" />
                    Try in Playground
                  </Button>
                </div>

                {/* Parameters Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead>
                      <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                        <th className="py-1.5 pr-4">Parameter</th>
                        <th className="py-1.5 pr-4">Type</th>
                        <th className="py-1.5 pr-4">Required</th>
                        <th className="py-1.5 pr-4">Default</th>
                        <th className="py-1.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70 tabular-nums">
                      {tool.parameters.map((param) => (
                        <tr key={param.name}>
                          <td className="py-2 pr-4 font-semibold text-foreground">{param.name}</td>
                          <td className="py-2 pr-4 text-muted-foreground">{param.type}</td>
                          <td className="py-2 pr-4">
                            {param.required ? (
                              <span className="text-red-600 font-semibold">Yes</span>
                            ) : (
                              <span className="text-muted-foreground">No</span>
                            )}
                          </td>
                          <td className="py-2 pr-4 text-muted-foreground">{param.default || '—'}</td>
                          <td className="py-2 text-foreground font-sans text-xs">{param.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>

          {/* Resources & Prompts Card */}
          <div className="rounded-none border border-border bg-card p-5 space-y-4 shadow-card">
            <div className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              MCP Resources & Prompts
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-none bg-secondary/65 p-3.5 space-y-1">
                <div className="font-mono text-xs font-bold text-foreground">originzero://capabilities</div>
                <div className="text-xs text-muted-foreground">
                  Dynamic resource detailing active pipeline engines, GHOST cache status, browser modes, and supported features.
                </div>
              </div>
              <div className="rounded-none bg-secondary/65 p-3.5 space-y-1">
                <div className="font-mono text-xs font-bold text-foreground">originzero://documentation</div>
                <div className="text-xs text-muted-foreground">
                  Comprehensive guide on tool parameters, policies, cache headers, and error codes.
                </div>
              </div>
              <div className="rounded-none bg-secondary/65 p-3.5 space-y-1 sm:col-span-2">
                <div className="font-mono text-xs font-bold text-foreground">Prompt: research_url</div>
                <div className="text-xs text-muted-foreground">
                  Pre-configured agent prompt template that chains <code className="font-mono text-foreground">inspect_source</code>, <code className="font-mono text-foreground">retrieve_url</code>, and <code className="font-mono text-foreground">extract_structured_data</code> to produce a synthesized research dossier.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MCP PLAYGROUND */}
      {activeTab === 'playground' && (
        <div className="space-y-6">
          <div className="rounded-none border border-border bg-card p-6 space-y-5 shadow-card">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-semibold text-foreground">Interactive Tool Tester</div>
                <div className="text-xs text-muted-foreground">
                  Execute live MCP tool calls against your workspace environment and inspect output in real time.
                </div>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 font-mono text-xs text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRawJson}
                    onChange={(e) => handleToggleRawJson(e.target.checked)}
                    className="size-3.5 rounded border-border accent-brand-accent"
                  />
                  <span>Edit Raw JSON</span>
                </label>
              </div>
            </div>

            <form onSubmit={handleExecutePlayground} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="mcp-tool-select" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Select MCP Tool
                  </label>
                  <select
                    id="mcp-tool-select"
                    value={selectedTool}
                    onChange={(e) => handleToolChange(e.target.value)}
                    className="h-10 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
                  >
                    {MCP_TOOLS.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} — ({t.category})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mcp-project-scope" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Project Scope
                  </label>
                  <select
                    id="mcp-project-scope"
                    value={playgroundProjectId}
                    onChange={(e) => setPlaygroundProjectId(e.target.value)}
                    className="h-10 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
                  >
                    <option value="">Default Workspace Scope</option>
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.name} ({p.environment})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Form Input fields or Raw JSON */}
              {useRawJson ? (
                <div>
                  <label htmlFor="mcp-raw-args" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Tool Arguments (JSON)
                  </label>
                  <textarea
                    id="mcp-raw-args"
                    rows={6}
                    value={rawArgsJson}
                    onChange={(e) => setRawArgsJson(e.target.value)}
                    className="w-full rounded-none border border-oz-white/15 bg-oz-ink p-3 font-mono text-xs text-slate-100 focus:border-brand-accent focus:outline-none"
                  />
                </div>
              ) : (
                <div className="rounded-none bg-secondary/65 p-4 space-y-3">
                  <div className="font-mono text-[11px] font-semibold text-foreground uppercase tracking-wider">
                    Parameters for {selectedTool}
                  </div>

                  {currentToolSpec.parameters.map((param) => {
                    const inputId = `mcp-param-${selectedTool}-${param.name}`;
                    return (
                      <div key={param.name} className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label htmlFor={inputId} className="font-mono text-xs text-foreground">
                            {param.name}{' '}
                            {param.required ? (
                              <span className="text-red-600">*</span>
                            ) : (
                              <span className="text-muted-foreground">(optional)</span>
                            )}
                          </label>
                          <span className="text-[11px] text-muted-foreground">{param.description}</span>
                        </div>

                        {param.type === 'boolean' ? (
                          <select
                            id={inputId}
                            value={playgroundArgs[param.name] ? 'true' : 'false'}
                            onChange={(e) =>
                              setPlaygroundArgs({
                                ...playgroundArgs,
                                [param.name]: e.target.value === 'true',
                              })
                            }
                            className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                          >
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        ) : param.options ? (
                          <select
                            id={inputId}
                            value={String(playgroundArgs[param.name] ?? param.default ?? '')}
                            onChange={(e) =>
                              setPlaygroundArgs({
                                ...playgroundArgs,
                                [param.name]: e.target.value || undefined,
                              })
                            }
                            className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                          >
                            {!param.required && <option value="">(unset)</option>}
                            {param.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : param.type === 'number' ? (
                          <input
                            id={inputId}
                            type="number"
                            value={playgroundArgs[param.name] ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setPlaygroundArgs({
                                ...playgroundArgs,
                                [param.name]: raw === '' ? undefined : Number(raw),
                              });
                            }}
                            placeholder={param.default || param.name}
                            className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                          />
                        ) : (
                          <input
                            id={inputId}
                            type="text"
                            value={playgroundArgs[param.name] ?? ''}
                            onChange={(e) =>
                              setPlaygroundArgs({
                                ...playgroundArgs,
                                [param.name]: e.target.value,
                              })
                            }
                            placeholder={param.default || param.name}
                            className="h-9 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button
                  type="submit"
                  disabled={executing}
                  className="rounded-none px-5 py-2.5 text-xs font-semibold cursor-pointer"
                >
                  {executing ? (
                    <>
                      <RefreshCw className="mr-2 size-3.5 animate-spin" />
                      Executing Tool...
                    </>
                  ) : (
                    <>
                      <Play className="mr-2 size-3.5" />
                      Execute Tool Call
                    </>
                  )}
                </Button>

                {typeof playgroundResult?.durationMs === 'number' && (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    Execution latency: <span className="font-semibold text-foreground">{playgroundResult.durationMs}ms</span>
                  </span>
                )}
              </div>
            </form>

            {/* Error view */}
            {playgroundError && (
              <div className="flex items-start gap-2.5 rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">
                <AlertCircle className="size-4 shrink-0 mt-0.5 text-red-600" />
                <div>
                  <div className="font-semibold">Execution Failed</div>
                  <div className="font-mono text-[11px] mt-0.5 text-red-800/80">{playgroundError}</div>
                </div>
              </div>
            )}

            {/* Result view */}
            {playgroundResult && (
              <div className="rounded-none border border-border bg-card overflow-hidden space-y-0">
                <div className="flex items-center justify-between border-b border-border bg-secondary/60 px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-700">
                      <span className="size-2 rounded-full bg-emerald-500" />
                      Status 200 OK
                    </span>
                    {playgroundResult.requestId && (
                      <span className="font-mono text-xs text-muted-foreground">
                        ID:{' '}
                        <button
                          type="button"
                          onClick={() => onInspectRequest?.(playgroundResult.requestId)}
                          className="font-semibold text-brand-accent hover:underline cursor-pointer"
                          title="Inspect trace in Requests section"
                        >
                          {playgroundResult.requestId}
                        </button>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex rounded-none border border-border bg-card p-0.5">
                      {(['preview', 'json', 'metadata'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setResultTab(tab)}
                          className={cn(
                            'px-2.5 py-1 text-[11px] font-mono rounded capitalize transition-colors cursor-pointer',
                            resultTab === tab
                              ? 'bg-primary text-primary-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-card">
                  {resultTab === 'preview' && (
                    <div className="space-y-3">
                      {playgroundResult.result?.markdown || playgroundResult.result?.content ? (
                        <div className="rounded-none border border-oz-white/15 bg-oz-ink p-4 max-h-96 overflow-y-auto">
                          <pre className="font-mono text-xs whitespace-pre-wrap text-slate-100">
                            {playgroundResult.result.markdown || playgroundResult.result.content}
                          </pre>
                        </div>
                      ) : (
                        <div className="rounded-none border border-oz-white/15 bg-oz-ink p-4 max-h-96 overflow-y-auto">
                          <pre className="font-mono text-xs whitespace-pre-wrap text-emerald-300">
                            {JSON.stringify(playgroundResult.result, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {resultTab === 'json' && (
                    <div className="rounded-none border border-oz-white/15 bg-oz-ink p-4 max-h-96 overflow-y-auto">
                      <pre className="font-mono text-xs text-emerald-300">
                        {JSON.stringify(playgroundResult, null, 2)}
                      </pre>
                    </div>
                  )}

                  {resultTab === 'metadata' && (() => {
                    const r = playgroundResult.result || {};
                    const pipelineLayer = r.selectedLayer || r.layer || null;
                    const tierOrFormat = r.recommendedTier || r.profile?.recommendedTier || r.format || null;
                    const statusLabel =
                      r.cacheStatus ||
                      r.confidence ||
                      r.mode ||
                      r.format ||
                      (typeof r.failed === 'boolean' ? (r.failed ? 'FAILED' : 'SUCCESS') : 'COMPLETED');
                    const score =
                      typeof r.qualityScore === 'number'
                        ? r.qualityScore
                        : typeof r.avgQualityScore === 'number'
                          ? r.avgQualityScore
                          : typeof r.profile?.avgQualityScore === 'number'
                            ? r.profile.avgQualityScore
                            : null;
                    const latency = playgroundResult.durationMs ?? r.latencyMs ?? 0;

                    return (
                      <div className="grid grid-cols-2 divide-y sm:grid-cols-4 sm:divide-y-0 sm:divide-x divide-border overflow-hidden rounded-none bg-secondary/65 font-mono text-xs">
                        <div className="p-3">
                          <div className="text-muted-foreground">
                            {pipelineLayer ? 'Selected Layer' : tierOrFormat ? 'Recommended Tier' : 'Tool'}
                          </div>
                          <div className="mt-1">
                            {pipelineLayer ? (
                              <TierBadge label={pipelineLayer} />
                            ) : (
                              <span className="font-bold text-foreground">
                                {tierOrFormat || playgroundResult.toolName || 'N/A'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="text-muted-foreground">Status / Mode</div>
                          <div className="mt-1 font-bold text-foreground">{statusLabel}</div>
                        </div>
                        <div className="p-3">
                          <div className="text-muted-foreground">Quality Score</div>
                          <div className="mt-1 font-bold tabular-nums text-brand-accent">
                            {score !== null ? `${score}/100` : '—'}
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="text-muted-foreground">Execution Time</div>
                          <div className="mt-1 font-bold tabular-nums text-foreground">{latency}ms</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: RECENT ACTIVITY */}
      {activeTab === 'activity' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-foreground">Recent Workspace Retrieval Activity</div>
              <div className="text-xs text-muted-foreground">
                All retrievals triggered via MCP or REST API are logged to persistent history with traces.
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadHistory()}
              disabled={historyLoading}
              className="rounded-none text-xs cursor-pointer"
            >
              <RefreshCw className={cn('mr-1.5 size-3', historyLoading && 'animate-spin')} />
              Refresh
            </Button>
          </div>

          <div className="rounded-none border border-border bg-card overflow-hidden shadow-card">
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-border bg-secondary/70 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5">Request ID</th>
                    <th className="px-4 py-2.5">Target Host / URL</th>
                    <th className="px-4 py-2.5">Pipeline Layer</th>
                    <th className="px-4 py-2.5">Latency</th>
                    <th className="px-4 py-2.5">Quality</th>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {recentHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                        {historyLoading ? 'Loading activity...' : 'No retrieval requests recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    recentHistory.map((req) => (
                      <tr key={req.requestId} className="hover:bg-secondary/50 transition-colors">
                        <td className="px-4 py-3 font-semibold text-foreground">{req.requestId}</td>
                        <td className="px-4 py-3 text-foreground max-w-[220px] truncate" title={req.url}>
                          {req.hostname}
                        </td>
                        <td className="px-4 py-3">
                          <TierBadge label={req.layer} />
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{req.latencyMs}ms</td>
                        <td className="px-4 py-3 text-foreground">
                          {typeof req.qualityScore === 'number' ? `Quality: ${req.qualityScore}/100` : '—'}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {new Date(req.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectRequest?.(req.requestId)}
                            className="text-xs font-semibold text-brand-accent hover:underline cursor-pointer"
                          >
                            Trace →
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: PROTOCOL GUIDES */}
      {activeTab === 'guides' && (
        <div className="space-y-6">
          <div className="rounded-none border border-border bg-card p-6 space-y-4 shadow-card">
            <h2 className="font-display text-base font-semibold text-foreground">Model Context Protocol Architecture</h2>
            <p className="text-xs text-muted-foreground leading-relaxed">
              OriginZero implements the Model Context Protocol specification (2024-11-05) via Streamable HTTP transports.
              Rather than having agents run their own browser sessions locally, OriginZero acts as a single retrieval layer.
              It checks the cache (GHOST), tries a direct fetch (LITE), runs a quality check (EDGE), and uses a real browser (LIVE)
              only when a page requires JavaScript rendering to read.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-2">
              <div className="rounded-none bg-secondary/65 p-4 space-y-1.5">
                <div className="font-semibold text-xs text-foreground">1. Authentication & Security</div>
                <div className="text-xs text-muted-foreground">
                  Every MCP request must provide your OriginZero API key via <code className="font-mono text-foreground">Authorization: Bearer oz_live_...</code>.
                  Requests are private to your workspace and bounded by your project concurrency and rate limits.
                </div>
              </div>

              <div className="rounded-none bg-secondary/65 p-4 space-y-1.5">
                <div className="font-semibold text-xs text-foreground">2. Private-Address Blocking</div>
                <div className="text-xs text-muted-foreground">
                  All destination URLs provided to tools are checked to block private and internal IP ranges (127.0.0.1, 10.0.0.0/8, 169.254.169.254, localhost)
                  and DNS rebinding attacks before any network socket is opened.
                </div>
              </div>

              <div className="rounded-none bg-secondary/65 p-4 space-y-1.5">
                <div className="font-semibold text-xs text-foreground">3. Session State Management</div>
                <div className="text-xs text-muted-foreground">
                  Streamable HTTP transports maintain persistent state through the <code className="font-mono text-foreground">Mcp-Session-Id</code> header,
                  enabling multi-turn reasoning and tool chaining across complex retrieval sessions.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Generate MCP API Key */}
      {showCreateKeyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mcp-create-key-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowCreateKeyModal(false);
              setCreatedSecret(null);
              setCreateKeyError(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-none border border-border bg-card p-6 shadow-float space-y-4">
            <div>
              <h2 id="mcp-create-key-title" className="font-display text-base font-semibold text-foreground">
                Generate MCP API Key
              </h2>
              <p className="text-xs text-muted-foreground">
                Create a scoped API key specifically for Claude Desktop or Cursor MCP clients.
              </p>
            </div>

            {createdSecret ? (
              <div className="space-y-4">
                <div className="rounded-none border border-emerald-200 bg-emerald-50/75 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                    <Check className="size-4" />
                    Key Generated Successfully
                  </div>
                  <div className="text-xs text-emerald-900/80">
                    Copy this key now. For security, it will not be displayed again:
                  </div>
                  <div className="rounded-none border border-oz-white/15 bg-oz-ink p-2.5 font-mono text-xs text-emerald-300 break-all select-all">
                    {createdSecret}
                  </div>
                </div>

                <Button
                  onClick={() => {
                    setShowCreateKeyModal(false);
                    setCreatedSecret(null);
                  }}
                  className="w-full rounded-none text-xs font-semibold cursor-pointer"
                >
                  Done (Key Injected)
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label htmlFor="mcp-key-label" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Key Label
                  </label>
                  <input
                    id="mcp-key-label"
                    type="text"
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    placeholder="Claude Desktop"
                    className="h-10 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="mcp-key-project" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Assign to Project
                  </label>
                  <select
                    id="mcp-key-project"
                    value={newKeyProjectId}
                    onChange={(e) => setNewKeyProjectId(e.target.value)}
                    className="h-10 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                  >
                    <option value="">Workspace-wide (no project scope)</option>
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.name} ({p.environment})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mcp-key-env" className="block font-mono text-xs font-medium text-foreground mb-1">
                    Environment
                  </label>
                  <select
                    id="mcp-key-env"
                    value={newKeyEnvironment}
                    onChange={(e) => setNewKeyEnvironment(e.target.value as 'development' | 'production')}
                    className="h-10 w-full rounded-none border border-border bg-card px-3 font-mono text-xs text-foreground focus:border-brand-accent focus:outline-none"
                  >
                    <option value="production">Production (oz_live_)</option>
                    <option value="development">Development (oz_test_)</option>
                  </select>
                </div>

                {createKeyError && (
                  <div className="rounded-none border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {createKeyError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setShowCreateKeyModal(false);
                      setCreateKeyError(null);
                    }}
                    className="rounded-none text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={createKeyBusy}
                    onClick={handleCreateNewMcpKey}
                    className="rounded-none text-xs font-semibold cursor-pointer"
                  >
                    {createKeyBusy ? 'Creating...' : 'Create Key'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
