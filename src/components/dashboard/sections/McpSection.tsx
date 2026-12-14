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
  category: 'retrieval' | 'extraction' | 'intelligence' | 'trace';
  parameters: Array<{
    name: string;
    type: string;
    required: boolean;
    default?: string;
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
        description: 'Retrieval mode: auto (pipeline managed), lite (HTTP only), or live (browser fallback enabled)',
      },
      {
        name: 'freshness',
        type: 'string',
        required: false,
        default: 'auto',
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
    toolsCount: 6,
    activeSessions: 0,
  });

  // Playground state
  const [selectedTool, setSelectedTool] = useState<string>('retrieve_url');
  const [playgroundArgs, setPlaygroundArgs] = useState<Record<string, any>>({
    url: 'https://news.ycombinator.com',
    mode: 'auto',
    freshness: 'auto',
    include_metadata: true,
  });
  const [rawArgsJson, setRawArgsJson] = useState<string>('');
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
  const [newKeyProjectId, setNewKeyProjectId] = useState<string>(selectedProjectId || projects[0]?.projectId || '');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [createKeyBusy, setCreateKeyBusy] = useState(false);
  const [createKeyError, setCreateKeyError] = useState<string | null>(null);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';
  const mcpEndpointUrl = `${originUrl}/mcp`;

  // Load server status & active keys
  const loadKeysAndStatus = useCallback(async () => {
    try {
      const [keysRes, statusRes] = await Promise.all([
        apiRequest<{ keys: ApiKeySummary[] }>('/api/keys').catch(() => ({ keys: [] })),
        apiRequest<any>('/api/mcp/status').catch(() => null),
      ]);
      setKeys(keysRes.keys || []);
      if (keysRes.keys?.length && !selectedKeyId) {
        setSelectedKeyId(keysRes.keys[0].keyId);
      }
      if (statusRes) {
        setServerStatus({
          status: statusRes.status || 'operational',
          protocolVersion: statusRes.protocolVersion || '2024-11-05',
          transport: statusRes.transport || 'Streamable HTTP',
          toolsCount: statusRes.tools?.length || 6,
          activeSessions: statusRes.activeSessions ?? 0,
        });
      }
    } catch {}
  }, [selectedKeyId]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{ requests: RequestListItem[] }>('/api/history?limit=15');
      setRecentHistory(res.requests || []);
    } catch {
      setRecentHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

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
    ? `oz_live_${activeKeySummary.keyPrefix || 'key'}••••••••••••••••`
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

  const copyToClipboard = (text: string, setter: (val: boolean) => void) => {
    void navigator.clipboard.writeText(text);
    setter(true);
    setTimeout(() => setter(false), 2000);
  };

  const handleSelectToolForPlayground = (toolSpec: McpToolSpec) => {
    setSelectedTool(toolSpec.name);
    setPlaygroundArgs(toolSpec.sampleArgs);
    setRawArgsJson(JSON.stringify(toolSpec.sampleArgs, null, 2));
    setActiveTab('playground');
  };

  const handleToolChange = (toolName: string) => {
    setSelectedTool(toolName);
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
      } catch (err) {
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
          projectId: selectedProjectId || undefined,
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
      const res = await apiRequest<{ apiKey: string; key: ApiKeySummary }>('/api/keys', {
        method: 'POST',
        body: {
          label: newKeyLabel || 'MCP Desktop Client',
          projectId: newKeyProjectId || undefined,
          environment: 'production',
        },
      });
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
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-[#111111] text-[#FFFFFF]">
              <Bot className="size-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#111111]">
                Model Context Protocol (MCP)
              </h1>
              <p className="font-mono text-xs text-[#6B7280]">
                Standardized agent protocol interface for Claude Desktop, Cursor, and autonomous web agents.
              </p>
            </div>
          </div>
        </div>

        {/* Quick Endpoint Copy Pill */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] px-3 py-1.5 font-mono text-xs text-[#111111]">
            <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-emerald-700">POST</span>
            <span className="truncate max-w-[200px] text-[#6B7280]">{mcpEndpointUrl}</span>
            <button
              type="button"
              onClick={() => copyToClipboard(mcpEndpointUrl, setCopiedEndpoint)}
              className="ml-1 text-[#6B7280] hover:text-[#111111] cursor-pointer"
              title="Copy MCP Endpoint"
            >
              {copiedEndpoint ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">Status</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="size-2 rounded-full bg-emerald-500" />
            <span className="text-sm font-semibold text-[#111111] capitalize">
              {serverStatus.status}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280]">Ready for client connections</div>
        </div>

        <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">Protocol Spec</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#111111]">
            {serverStatus.protocolVersion}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280]">{serverStatus.transport}</div>
        </div>

        <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">Registered Tools</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#111111]">
            {serverStatus.toolsCount} Active Tools
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280]">GHOST, LITE, EDGE, LIVE, SIR</div>
        </div>

        <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">Resources & Prompts</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#111111]">
            2 Resources / 1 Prompt
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280]">originzero:// capabilities</div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex border-b border-[#EAEAEA] gap-2 overflow-x-auto">
        {[
          { id: 'setup', label: 'Connection Setup', icon: Terminal },
          { id: 'tools', label: 'Tools Catalog (6)', icon: Layers },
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
                  ? 'border-[#111111] text-[#111111] font-semibold'
                  : 'border-transparent text-[#6B7280] hover:border-[#EAEAEA] hover:text-[#111111]'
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
          <div className="rounded-2xl border border-[#EAEAEA] bg-[#F7F7F7]/60 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-xs font-semibold text-[#111111]">Active API Key Selection</div>
                <div className="font-mono text-[11px] text-[#6B7280]">
                  Select an existing API key to automatically inject into config snippets below.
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
                    className="h-9 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  >
                    {keys.map((k) => (
                      <option key={k.keyId} value={k.keyId}>
                        {k.label} ({k.keyPrefix ? `oz_...${k.keyPrefix}` : 'key'})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="font-mono text-xs text-amber-600">No active keys found</span>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCreateKeyModal(true)}
                  className="rounded-xl border-[#111111] text-xs font-medium cursor-pointer"
                >
                  <Plus className="mr-1 size-3.5" />
                  Generate MCP Key
                </Button>
              </div>
            </div>

            {/* Custom Key Paste Option */}
            <div className="mt-3 flex items-center gap-2 border-t border-[#EAEAEA] pt-3">
              <span className="font-mono text-[11px] text-[#6B7280]">Or paste plaintext key:</span>
              <input
                type="text"
                placeholder="oz_live_..."
                value={customKeyText}
                onChange={(e) => setCustomKeyText(e.target.value)}
                className="h-7 w-64 rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] px-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
              />
              {customKeyText && (
                <button
                  type="button"
                  onClick={() => setCustomKeyText('')}
                  className="font-mono text-[11px] text-[#6B7280] hover:text-[#111111]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Client Selection Sub-Tabs */}
          <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] overflow-hidden">
            <div className="flex border-b border-[#EAEAEA] bg-[#F7F7F7] px-4">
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
                      ? 'border-[#111111] text-[#111111] font-semibold bg-[#FFFFFF]'
                      : 'border-transparent text-[#6B7280] hover:text-[#111111]'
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
                      <div className="text-sm font-semibold text-[#111111]">
                        Claude Desktop Configuration
                      </div>
                      <div className="text-xs text-[#6B7280]">
                        Paste this block into your Claude Desktop configuration file to grant Claude web browsing capabilities.
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyToClipboard(claudeDesktopConfig, setCopiedConfig)}
                      className="rounded-xl border-[#EAEAEA] text-xs font-mono cursor-pointer"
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
                  <div className="relative rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 text-[#FFFFFF]">
                    <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0]">{claudeDesktopConfig}</pre>
                  </div>

                  {/* File paths card */}
                  <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-2">
                    <div className="font-mono text-[11px] font-semibold text-[#111111] uppercase tracking-wider">
                      Configuration File Locations
                    </div>
                    <div className="space-y-1 font-mono text-xs text-[#6B7280]">
                      <div className="flex items-start gap-2">
                        <span className="font-semibold text-[#111111] min-w-[70px]">macOS:</span>
                        <code className="bg-[#FFFFFF] px-2 py-0.5 rounded border border-[#EAEAEA] text-[#111111] break-all select-all">
                          ~/Library/Application Support/Claude/claude_desktop_config.json
                        </code>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="font-semibold text-[#111111] min-w-[70px]">Windows:</span>
                        <code className="bg-[#FFFFFF] px-2 py-0.5 rounded border border-[#EAEAEA] text-[#111111] break-all select-all">
                          %APPDATA%\Claude\claude_desktop_config.json
                        </code>
                      </div>
                    </div>
                    <div className="pt-2 text-[11px] text-[#6B7280]">
                      After editing, completely restart Claude Desktop. The hammer icon in the bottom-right of chat will display all 6 OriginZero tools.
                    </div>
                  </div>
                </div>
              )}

              {clientTab === 'cursor' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-sm font-semibold text-[#111111]">Cursor IDE Configuration</div>
                      <div className="text-xs text-[#6B7280]">
                        Add OriginZero to your project root under <code className="font-mono">.cursor/mcp.json</code> or through Cursor Settings → Features → MCP.
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyToClipboard(cursorConfig, setCopiedConfig)}
                      className="rounded-xl border-[#EAEAEA] text-xs font-mono cursor-pointer"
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

                  <div className="relative rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 text-[#FFFFFF]">
                    <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0]">{cursorConfig}</pre>
                  </div>

                  <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-2">
                    <div className="font-mono text-[11px] font-semibold text-[#111111] uppercase tracking-wider">
                      Quick Setup Steps
                    </div>
                    <ol className="list-decimal pl-5 space-y-1 text-xs text-[#6B7280]">
                      <li>
                        Create file <code className="font-mono text-[#111111]">.cursor/mcp.json</code> in your project repository root.
                      </li>
                      <li>Paste the configuration above.</li>
                      <li>In Cursor, open Composer or Agent chat and type <code className="font-mono text-[#111111]">@originzero</code> or instruct Cursor to search the web using OriginZero tools.</li>
                    </ol>
                  </div>
                </div>
              )}

              {clientTab === 'curl' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-[#111111]">Direct Streamable HTTP / cURL</div>
                    <div className="text-xs text-[#6B7280]">
                      The OriginZero MCP server communicates over Streamable HTTP (POST /mcp) with SSE support.
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-xs font-semibold text-[#111111] mb-1">
                      1. Session Initialization Request
                    </div>
                    <div className="relative rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 text-[#FFFFFF]">
                      <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0]">{curlInitialize}</pre>
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-xs font-semibold text-[#111111] mb-1">
                      2. Tool Invocation Request (tools/call)
                    </div>
                    <div className="relative rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 text-[#FFFFFF]">
                      <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0]">{curlToolCall}</pre>
                    </div>
                  </div>
                </div>
              )}

              {clientTab === 'typescript' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-[#111111]">TypeScript SDK Integration</div>
                    <div className="text-xs text-[#6B7280]">
                      Connect from Node.js, Next.js, or Bun using the official <code className="font-mono">@modelcontextprotocol/sdk</code> package.
                    </div>
                  </div>

                  <div className="relative rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 text-[#FFFFFF]">
                    <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0]">{typescriptSnippet}</pre>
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
              <div className="text-sm font-semibold text-[#111111]">OriginZero MCP Tools Specification</div>
              <div className="text-xs text-[#6B7280]">
                All tools are registered on the Streamable HTTP endpoint and enforce organization tenant isolation and rate limits.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {MCP_TOOLS.map((tool) => (
              <div
                key={tool.name}
                className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-5 space-y-4"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#111111]">{tool.name}</span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 font-mono text-[10px] uppercase font-semibold',
                          tool.category === 'retrieval' && 'bg-blue-100 text-blue-800',
                          tool.category === 'extraction' && 'bg-purple-100 text-purple-800',
                          tool.category === 'intelligence' && 'bg-amber-100 text-amber-800',
                          tool.category === 'trace' && 'bg-zinc-100 text-zinc-800'
                        )}
                      >
                        {tool.category}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#6B7280]">{tool.description}</p>
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSelectToolForPlayground(tool)}
                    className="shrink-0 rounded-xl border-[#111111] text-xs cursor-pointer"
                  >
                    <Play className="mr-1.5 size-3" />
                    Try in Playground
                  </Button>
                </div>

                {/* Parameters Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead>
                      <tr className="border-b border-[#EAEAEA] text-[10px] uppercase tracking-wider text-[#6B7280]">
                        <th className="py-1.5 pr-4">Parameter</th>
                        <th className="py-1.5 pr-4">Type</th>
                        <th className="py-1.5 pr-4">Required</th>
                        <th className="py-1.5 pr-4">Default</th>
                        <th className="py-1.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EAEAEA]/60">
                      {tool.parameters.map((param) => (
                        <tr key={param.name}>
                          <td className="py-2 pr-4 font-semibold text-[#111111]">{param.name}</td>
                          <td className="py-2 pr-4 text-[#6B7280]">{param.type}</td>
                          <td className="py-2 pr-4">
                            {param.required ? (
                              <span className="text-rose-600 font-semibold">Yes</span>
                            ) : (
                              <span className="text-[#6B7280]">No</span>
                            )}
                          </td>
                          <td className="py-2 pr-4 text-[#6B7280]">{param.default || '—'}</td>
                          <td className="py-2 text-[#111111] font-sans text-xs">{param.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>

          {/* Resources & Prompts Card */}
          <div className="rounded-2xl border border-[#EAEAEA] bg-[#F7F7F7] p-5 space-y-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
              MCP Resources & Prompts
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5 space-y-1">
                <div className="font-mono text-xs font-bold text-[#111111]">originzero://capabilities</div>
                <div className="text-xs text-[#6B7280]">
                  Dynamic resource detailing active pipeline engines, GHOST cache status, browser modes, and supported features.
                </div>
              </div>
              <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5 space-y-1">
                <div className="font-mono text-xs font-bold text-[#111111]">originzero://documentation</div>
                <div className="text-xs text-[#6B7280]">
                  Comprehensive guide on tool parameters, policies, cache headers, and error codes.
                </div>
              </div>
              <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-3.5 space-y-1 sm:col-span-2">
                <div className="font-mono text-xs font-bold text-[#111111]">Prompt: research_url</div>
                <div className="text-xs text-[#6B7280]">
                  Pre-configured agent prompt template that chains <code className="font-mono">inspect_source</code>, <code className="font-mono">retrieve_url</code>, and <code className="font-mono">extract_structured_data</code> to produce a synthesized research dossier.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MCP PLAYGROUND */}
      {activeTab === 'playground' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-semibold text-[#111111]">Interactive Tool Tester</div>
                <div className="text-xs text-[#6B7280]">
                  Execute live MCP tool calls against your workspace environment and inspect output in real time.
                </div>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 font-mono text-xs text-[#6B7280] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRawJson}
                    onChange={(e) => setUseRawJson(e.target.checked)}
                    className="size-3.5 rounded border-[#EAEAEA] text-[#111111]"
                  />
                  <span>Edit Raw JSON</span>
                </label>
              </div>
            </div>

            <form onSubmit={handleExecutePlayground} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-mono text-xs font-medium text-[#111111] mb-1">
                    Select MCP Tool
                  </label>
                  <select
                    value={selectedTool}
                    onChange={(e) => handleToolChange(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  >
                    {MCP_TOOLS.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} — ({t.category})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-mono text-xs font-medium text-[#111111] mb-1">
                    Project Scope
                  </label>
                  <select
                    value={selectedProjectId}
                    disabled
                    className="h-10 w-full rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] px-3 font-mono text-xs text-[#6B7280]"
                  >
                    <option value="">Default Workspace Scope</option>
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Form Input fields or Raw JSON */}
              {useRawJson ? (
                <div>
                  <label className="block font-mono text-xs font-medium text-[#111111] mb-1">
                    Tool Arguments (JSON)
                  </label>
                  <textarea
                    rows={6}
                    value={rawArgsJson}
                    onChange={(e) => setRawArgsJson(e.target.value)}
                    className="w-full rounded-xl border border-[#EAEAEA] bg-[#111111] p-3 font-mono text-xs text-[#FFFFFF] focus:outline-none"
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-3">
                  <div className="font-mono text-[11px] font-semibold text-[#111111] uppercase tracking-wider">
                    Parameters for {selectedTool}
                  </div>

                  {currentToolSpec.parameters.map((param) => (
                    <div key={param.name} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="font-mono text-xs text-[#111111]">
                          {param.name}{' '}
                          {param.required ? (
                            <span className="text-rose-600">*</span>
                          ) : (
                            <span className="text-[#6B7280]">(optional)</span>
                          )}
                        </label>
                        <span className="text-[11px] text-[#6B7280]">{param.description}</span>
                      </div>

                      {param.type === 'boolean' ? (
                        <select
                          value={playgroundArgs[param.name] ? 'true' : 'false'}
                          onChange={(e) =>
                            setPlaygroundArgs({
                              ...playgroundArgs,
                              [param.name]: e.target.value === 'true',
                            })
                          }
                          className="h-9 w-full rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs"
                        >
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={playgroundArgs[param.name] ?? ''}
                          onChange={(e) =>
                            setPlaygroundArgs({
                              ...playgroundArgs,
                              [param.name]: e.target.value,
                            })
                          }
                          placeholder={param.default || param.name}
                          className="h-9 w-full rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button
                  type="submit"
                  disabled={executing}
                  className="rounded-xl bg-[#111111] px-5 py-2.5 text-xs font-semibold text-[#FFFFFF] hover:bg-[#111111]/90 cursor-pointer"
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

                {playgroundResult?.durationMs && (
                  <span className="font-mono text-xs text-[#6B7280]">
                    Execution latency: <span className="font-semibold text-[#111111]">{playgroundResult.durationMs}ms</span>
                  </span>
                )}
              </div>
            </form>

            {/* Error view */}
            {playgroundError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Execution Failed</div>
                  <div className="font-mono text-[11px] mt-0.5">{playgroundError}</div>
                </div>
              </div>
            )}

            {/* Result view */}
            {playgroundResult && (
              <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] overflow-hidden space-y-0">
                <div className="flex items-center justify-between border-b border-[#EAEAEA] bg-[#F7F7F7] px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-700">
                      <span className="size-2 rounded-full bg-emerald-500" />
                      Status 200 OK
                    </span>
                    {playgroundResult.requestId && (
                      <span className="font-mono text-xs text-[#6B7280]">
                        ID:{' '}
                        <button
                          type="button"
                          onClick={() => onInspectRequest?.(playgroundResult.requestId)}
                          className="font-semibold text-[#111111] hover:underline cursor-pointer"
                          title="Inspect trace in Requests section"
                        >
                          {playgroundResult.requestId}
                        </button>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-0.5">
                      {(['preview', 'json', 'metadata'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setResultTab(tab)}
                          className={cn(
                            'px-2.5 py-1 text-[11px] font-mono rounded capitalize transition-colors cursor-pointer',
                            resultTab === tab
                              ? 'bg-[#111111] text-[#FFFFFF]'
                              : 'text-[#6B7280] hover:text-[#111111]'
                          )}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-[#FFFFFF]">
                  {resultTab === 'preview' && (
                    <div className="space-y-3">
                      {playgroundResult.result?.markdown || playgroundResult.result?.content ? (
                        <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 max-h-96 overflow-y-auto">
                          <pre className="font-mono text-xs whitespace-pre-wrap text-[#111111]">
                            {playgroundResult.result.markdown || playgroundResult.result.content}
                          </pre>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 max-h-96 overflow-y-auto">
                          <pre className="font-mono text-xs whitespace-pre-wrap text-[#111111]">
                            {JSON.stringify(playgroundResult.result, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {resultTab === 'json' && (
                    <div className="rounded-xl border border-[#EAEAEA] bg-[#111111] p-4 max-h-96 overflow-y-auto">
                      <pre className="font-mono text-xs text-[#E0E0E0]">
                        {JSON.stringify(playgroundResult, null, 2)}
                      </pre>
                    </div>
                  )}

                  {resultTab === 'metadata' && (
                    <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                      <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                        <div className="text-[#6B7280]">Selected Layer</div>
                        <div className="font-bold text-[#111111]">
                          {playgroundResult.result?.selectedLayer || 'DIRECT / HTTP'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                        <div className="text-[#6B7280]">Cache Status</div>
                        <div className="font-bold text-[#111111]">
                          {playgroundResult.result?.cacheStatus || 'MISS / EVALUATED'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                        <div className="text-[#6B7280]">Quality Score</div>
                        <div className="font-bold text-[#111111]">
                          {playgroundResult.result?.qualityScore ?? '0.92'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                        <div className="text-[#6B7280]">Execution Time</div>
                        <div className="font-bold text-[#111111]">
                          {playgroundResult.durationMs}ms
                        </div>
                      </div>
                    </div>
                  )}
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
              <div className="text-sm font-semibold text-[#111111]">Recent Workspace Retrieval Activity</div>
              <div className="text-xs text-[#6B7280]">
                All retrievals triggered via MCP or REST API are logged to persistent history with traces.
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadHistory()}
              disabled={historyLoading}
              className="rounded-xl text-xs cursor-pointer"
            >
              <RefreshCw className={cn('mr-1.5 size-3', historyLoading && 'animate-spin')} />
              Refresh
            </Button>
          </div>

          <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-[#EAEAEA] bg-[#F7F7F7] text-[10px] uppercase tracking-wider text-[#6B7280]">
                    <th className="px-4 py-2.5">Request ID</th>
                    <th className="px-4 py-2.5">Target Host / URL</th>
                    <th className="px-4 py-2.5">Pipeline Layer</th>
                    <th className="px-4 py-2.5">Latency</th>
                    <th className="px-4 py-2.5">Quality</th>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAEAEA]">
                  {recentHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#6B7280]">
                        {historyLoading ? 'Loading activity...' : 'No retrieval requests recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    recentHistory.map((req) => (
                      <tr key={req.requestId} className="hover:bg-[#F7F7F7]/60">
                        <td className="px-4 py-3 font-semibold text-[#111111]">{req.requestId}</td>
                        <td className="px-4 py-3 text-[#111111] max-w-[220px] truncate" title={req.url}>
                          {req.hostname}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] uppercase font-semibold text-zinc-800">
                            {req.layer}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#6B7280]">{req.latencyMs}ms</td>
                        <td className="px-4 py-3 text-[#111111]">{req.qualityScore.toFixed(2)}</td>
                        <td className="px-4 py-3 text-[#6B7280]">
                          {new Date(req.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectRequest?.(req.requestId)}
                            className="text-xs font-semibold text-[#111111] hover:underline cursor-pointer"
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
          <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#111111]">Model Context Protocol Architecture</h2>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              OriginZero implements the Model Context Protocol specification (2024-11-05) via Streamable HTTP transports.
              Rather than having agents execute arbitrary headless browser sessions locally, OriginZero acts as an intelligent
              retrieval boundary. It intercepts web requests, consults the GHOST cache, attempts fast LITE HTTP extraction,
              evaluates content quality via EDGE, and escalates to LIVE headless browsers only when JavaScript execution or
              anti-bot challenge resolution is required.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-2">
              <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-1.5">
                <div className="font-semibold text-xs text-[#111111]">1. Authentication & Security</div>
                <div className="text-xs text-[#6B7280]">
                  Every MCP request must provide your OriginZero API key via <code className="font-mono text-[#111111]">Authorization: Bearer oz_live_...</code>.
                  Requests are strictly tenant-isolated and bounded by your project concurrency and rate limits.
                </div>
              </div>

              <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-1.5">
                <div className="font-semibold text-xs text-[#111111]">2. Anti-SSRF Defense</div>
                <div className="text-xs text-[#6B7280]">
                  All destination URLs provided to tools are validated against internal IP ranges (127.0.0.1, 10.0.0.0/8, 169.254.169.254, localhost)
                  and DNS rebinding attacks before any network socket is opened.
                </div>
              </div>

              <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 space-y-1.5">
                <div className="font-semibold text-xs text-[#111111]">3. Session State Management</div>
                <div className="text-xs text-[#6B7280]">
                  Streamable HTTP transports maintain persistent state through the <code className="font-mono text-[#111111]">Mcp-Session-Id</code> header,
                  enabling multi-turn reasoning and tool chaining across complex retrieval sessions.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Generate MCP API Key */}
      {showCreateKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 shadow-xl space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#111111]">Generate MCP API Key</h2>
              <p className="text-xs text-[#6B7280]">
                Create a scoped API key specifically for Claude Desktop or Cursor MCP clients.
              </p>
            </div>

            {createdSecret ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                    <Check className="size-4" />
                    Key Generated Successfully
                  </div>
                  <div className="text-xs text-[#6B7280]">
                    Copy this key now. For security, it will not be displayed again:
                  </div>
                  <div className="rounded-lg border border-emerald-300 bg-[#FFFFFF] p-2.5 font-mono text-xs text-[#111111] break-all select-all">
                    {createdSecret}
                  </div>
                </div>

                <Button
                  onClick={() => {
                    setShowCreateKeyModal(false);
                    setCreatedSecret(null);
                  }}
                  className="w-full rounded-xl bg-[#111111] text-xs font-semibold text-[#FFFFFF]"
                >
                  Done (Key Injected)
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="block font-mono text-xs font-medium text-[#111111] mb-1">
                    Key Label
                  </label>
                  <input
                    type="text"
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    placeholder="Claude Desktop"
                    className="h-10 w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-mono text-xs font-medium text-[#111111] mb-1">
                    Assign to Project
                  </label>
                  <select
                    value={newKeyProjectId}
                    onChange={(e) => setNewKeyProjectId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.name} ({p.environment})
                      </option>
                    ))}
                  </select>
                </div>

                {createKeyError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {createKeyError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCreateKeyModal(false)}
                    className="rounded-xl text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={createKeyBusy}
                    onClick={handleCreateNewMcpKey}
                    className="rounded-xl bg-[#111111] text-xs font-semibold text-[#FFFFFF] hover:bg-[#111111]/90 cursor-pointer"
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
