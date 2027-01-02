import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  Play,
  RefreshCw,
  Search,
  Terminal,
} from 'lucide-react';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { AnimatedBeam, PageHero, Timeline } from '@/src/components/shared/page';
import { Button } from '@/src/components/ui/button';
import { useFirebase } from '@/src/components/FirebaseProvider';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { ApiError, apiRequest } from '@/src/lib/apiClient';
import { syncRetrievalsToFirestore } from '@/src/lib/firestoreSync';
import { cn } from '@/src/lib/utils';
import type { ProjectSummary } from '@/src/components/dashboard/types';

interface OpenApiEndpoint {
  id: string;
  method: string;
  path: string;
  tag: string;
  summary: string;
  description?: string;
  security?: unknown[];
  parameters?: Array<{ name: string; in: string; required?: boolean; schema?: Record<string, unknown> }>;
  responses: Record<string, { description?: string }>;
}

interface WorkflowExample {
  id: string;
  title: string;
  description: string;
  curl: string;
  typescript: string;
  python: string;
}

const WORKFLOW_EXAMPLES = (originBase: string): WorkflowExample[] => [
  {
    id: 'retrieval',
    title: '1. Web Retrieval & Cited Markdown',
    description: 'Fetch web pages with automatic cache, direct HTTP, quality check, and browser fallback.',
    curl: `curl -X POST "${originBase}/api/retrieve" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"url":"https://example.com","policy":"balanced"}'`,
    typescript: `import { OriginZeroClient } from './sdk/typescript/originzeroClient';\nconst client = new OriginZeroClient({ baseUrl: "${originBase}", apiKey: process.env.ORIGINZERO_API_KEY! });\nconst res = await client.retrieveUrl({ url: "https://example.com", policy: "balanced" });\nconsole.log(res.selectedLayer, res.qualityScore);`,
    python: `from originzero_client import OriginZeroClient\nclient = OriginZeroClient(base_url="${originBase}", api_key="oz_live_your_key")\nres = client.retrieve_url("https://example.com", policy="balanced")\nprint(res["selectedLayer"], res["qualityScore"])`,
  },
  {
    id: 'spaces',
    title: '2. Knowledge Ingestion & Spaces',
    description: 'Organize immutable Raw Vault documents into permissioned Knowledge Spaces.',
    curl: `curl -X POST "${originBase}/api/model-intelligence/spaces" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Engineering Docs","visibility":"workspace"}'`,
    typescript: `const space = await client.createSpace({ name: "Engineering Docs", visibility: "workspace" });\nconst artifacts = await client.listVaultArtifacts();`,
    python: `space = client.create_space(name="Engineering Docs")\nartifacts = client.list_vault_artifacts()`,
  },
  {
    id: 'hybrid',
    title: '3. Search Your Data & Evidence',
    description: 'Combine keyword search and semantic search with merged source citations.',
    curl: `curl -X POST "${originBase}/api/model-intelligence/retrieval/search" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"query":"SOC2 encryption controls","mode":"hybrid","topK":8}'`,
    typescript: `const hits = await client.searchHybrid({ query: "SOC2 encryption controls", mode: "hybrid", topK: 8 });\nconst ctx = await client.buildRetrievalContext({ query: "SOC2 encryption controls" });`,
    python: `hits = client.search_hybrid("SOC2 encryption controls", mode="hybrid", top_k=8)\nctx = client.build_retrieval_context("SOC2 encryption controls")`,
  },
  {
    id: 'workspace',
    title: '4. Chat With Your Data',
    description: 'Ask grounded questions across private knowledge spaces using your connected AI model.',
    curl: `curl -X POST "${originBase}/api/model-intelligence/workspaces/ws_123/chat" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"message":"Summarize our incident SLA with citations"}'`,
    typescript: `const answer = await client.chatWorkspace("ws_123", { message: "Summarize our incident SLA with citations" });`,
    python: `answer = client.chat_workspace("ws_123", message="Summarize our incident SLA with citations")`,
  },
  {
    id: 'connectors',
    title: '5. Universal Connectors Sync',
    description: 'Discover external sources and run incremental syncs into Vault & Spaces.',
    curl: `curl -X POST "${originBase}/api/model-intelligence/connectors/conn_123/sync" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"mode":"incremental"}'`,
    typescript: `const catalog = await client.listConnectorCatalog();\nconst sync = await client.syncConnector("conn_123", { mode: "incremental" });`,
    python: `catalog = client.list_connector_catalog()\nsync = client.sync_connector("conn_123", mode="incremental")`,
  },
  {
    id: 'evaluation',
    title: '6. Datasets & Model Evaluation',
    description: 'Evaluate groundedness, citation fidelity, and hallucination rates across models.',
    curl: `curl -X POST "${originBase}/api/model-intelligence/evaluation/runs" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"datasetId":"ds_123","modelId":"mod_123","name":"Regression Check"}'`,
    typescript: `const run = await client.runEvaluation({ datasetId: "ds_123", modelId: "mod_123", name: "Regression Check" });`,
    python: `run = client.run_evaluation(dataset_id="ds_123", model_id="mod_123", name="Regression Check")`,
  },
  {
    id: 'temporal',
    title: '7. Temporal & ModelOps Drift',
    description: 'Capture immutable historical web snapshots and inspect observability telemetry.',
    curl: `curl -X POST "${originBase}/api/temporal/snapshot" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{"url":"https://docs.example.com/pricing"}'`,
    typescript: `const snap = await client.captureSnapshot({ url: "https://docs.example.com/pricing" });\nconst obs = await client.getObservabilityOverview();`,
    python: `snap = client.capture_snapshot("https://docs.example.com/pricing")\nobs = client.get_observability_overview()`,
  },
  {
    id: 'billing',
    title: '8. Idempotent Metering & Quotas',
    description: 'Record deduplicated usage events and verify spending caps atomically.',
    curl: `curl -X POST "${originBase}/api/commercial/usage/events" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Idempotency-Key: op_001" \\\n  -H "Content-Type: application/json" \\\n  -d '{"usageCategory":"model_inference","operationId":"op_001","idempotencyKey":"op_001","quantity":1,"enforceQuota":true}'`,
    typescript: `const evt = await client.recordUsageEvent({\n  usageCategory: "model_inference",\n  operationId: "op_001",\n  idempotencyKey: "op_001",\n  quantity: 1,\n  enforceQuota: true,\n});`,
    python: `evt = client.record_usage_event(\n    usage_category="model_inference",\n    operation_id="op_001",\n    idempotency_key="op_001",\n    quantity=1,\n    enforce_quota=True,\n)`,
  },
];

export function PlaygroundSection({
  projects,
  selectedProjectId,
  initialShowDocs = false,
}: {
  projects: ProjectSummary[];
  selectedProjectId: string;
  initialShowDocs?: boolean;
}) {
  const { user: firebaseUser } = useFirebase();
  const { navigate } = useCustomerAuth();
  const [portalTab, setPortalTab] = useState<'playground' | 'reference' | 'guides'>(
    initialShowDocs ? 'reference' : 'playground'
  );
  const [url, setUrl] = useState('https://example.com');
  const [policy, setPolicy] = useState<'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness'>('balanced');
  const [bypassCache, setBypassCache] = useState(false);
  const [allowBrowser, setAllowBrowser] = useState(true);
  const [maxAgeSeconds, setMaxAgeSeconds] = useState('300');
  const [projectId, setProjectId] = useState(selectedProjectId || '');

  useEffect(() => {
    setProjectId(selectedProjectId || '');
  }, [selectedProjectId]);

  const [loading, setLoading] = useState(false);
  const [errorDetail, setErrorDetail] = useState<{ message: string; status?: number; code?: string } | null>(null);
  const [result, setResult] = useState<any>(null);
  const [outputTab, setOutputTab] = useState<'markdown' | 'json' | 'trace'>('markdown');
  const [snippetLang, setSnippetLang] = useState<'curl' | 'typescript' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Live OpenAPI 3.1 explorer state
  const [openApiEndpoints, setOpenApiEndpoints] = useState<OpenApiEndpoint[]>([]);
  const [openApiLoading, setOpenApiLoading] = useState(false);
  const [apiSearch, setApiSearch] = useState('');
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('POST:/api/retrieve');
  const [refLang, setRefLang] = useState<'curl' | 'typescript' | 'python'>('curl');
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>('retrieval');
  const [workflowLang, setWorkflowLang] = useState<'curl' | 'typescript' | 'python'>('typescript');
  const [copiedWorkflow, setCopiedWorkflow] = useState(false);

  useEffect(() => {
    if (portalTab !== 'reference' || openApiEndpoints.length > 0) return;
    setOpenApiLoading(true);
    fetch('/openapi.json')
      .then((r) => r.json())
      .then((spec) => {
        const list: OpenApiEndpoint[] = [];
        const pathsObj = spec?.paths || {};
        for (const [pathStr, methods] of Object.entries<any>(pathsObj)) {
          for (const [method, op] of Object.entries<any>(methods || {})) {
            if (!['get', 'post', 'put', 'patch', 'delete'].includes(method.toLowerCase())) continue;
            list.push({
              id: `${method.toUpperCase()}:${pathStr}`,
              method: method.toUpperCase(),
              path: pathStr,
              tag: op?.tags?.[0] || 'General',
              summary: op?.summary || pathStr,
              description: op?.description,
              security: op?.security,
              parameters: op?.parameters,
              responses: op?.responses || {},
            });
          }
        }
        setOpenApiEndpoints(list);
        if (list.length > 0 && !list.some((e) => e.id === selectedEndpointId)) {
          setSelectedEndpointId(list[0].id);
        }
      })
      .catch(() => {})
      .finally(() => setOpenApiLoading(false));
  }, [portalTab, openApiEndpoints.length, selectedEndpointId]);

  const originBase =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';

  const parsedMaxAge = maxAgeSeconds.trim() ? Number(maxAgeSeconds) : undefined;
  const payloadObj = {
    url,
    policy,
    ...(bypassCache ? { bypassCache: true } : {}),
    ...(!allowBrowser ? { allowBrowser: false } : {}),
    ...(parsedMaxAge !== undefined && Number.isFinite(parsedMaxAge) && parsedMaxAge !== 300
      ? { maxAgeSeconds: Math.max(0, Math.min(86400, Math.round(parsedMaxAge))) }
      : {}),
    ...(projectId ? { projectId } : {}),
  };

  const snippets: Record<'curl' | 'typescript' | 'python', string> = {
    curl: `curl -X POST "${originBase}/api/retrieve" \\\n  -H "Authorization: Bearer oz_live_your_api_key" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(payloadObj)}'`,
    typescript: `import { OriginZeroClient } from './sdk/typescript/originzeroClient';\n\nconst client = new OriginZeroClient({\n  baseUrl: "${originBase}",\n  apiKey: process.env.ORIGINZERO_API_KEY!,\n});\n\nconst data = await client.retrieveUrl(${JSON.stringify(payloadObj, null, 2)});\nconsole.log(data.selectedLayer, data.qualityScore, data.markdown);`,
    python: `import os\nfrom sdk.python.originzero_client import OriginZeroClient\n\nclient = OriginZeroClient(base_url="${originBase}", api_key=os.environ["ORIGINZERO_API_KEY"])\npayload = client.retrieve_url(\n    url="${url}",\n    policy="${policy}",\n)\nprint(payload["selectedLayer"], payload["qualityScore"], payload["markdown"])`,
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorDetail(null);
    setResult(null);
    try {
      const bodyPayload: Record<string, unknown> = {
        url,
        policy,
        bypassCache,
        allowBrowser,
        ...(projectId ? { projectId } : {}),
      };
      if (parsedMaxAge !== undefined && Number.isFinite(parsedMaxAge)) {
        bodyPayload.maxAgeSeconds = Math.max(0, Math.min(86400, Math.round(parsedMaxAge)));
      }
      const res = await apiRequest<any>('/api/retrieve', {
        method: 'POST',
        body: bodyPayload,
      });
      setResult(res);
      if (firebaseUser?.emailVerified && res?.requestId) {
        void syncRetrievalsToFirestore(firebaseUser, [
          {
            requestId: String(res.requestId),
            url: String(res.url || url),
            selectedLayer: res.selectedLayer,
            resultStatus: res.status || 'ok',
            failed: Boolean(res.errorCode),
            errorCode: res.errorCode || null,
          },
        ]).catch(() => {});
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorDetail({ message: err.message, status: err.status, code: err.code });
      } else {
        setErrorDetail({ message: err instanceof Error ? err.message : 'Retrieval execution failed.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippets[snippetLang]);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {}
  };

  const filteredEndpoints = useMemo(() => {
    const q = apiSearch.trim().toLowerCase();
    if (!q) return openApiEndpoints;
    return openApiEndpoints.filter(
      (ep) =>
        ep.path.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.tag.toLowerCase().includes(q) ||
        ep.method.toLowerCase().includes(q)
    );
  }, [openApiEndpoints, apiSearch]);

  const endpointsByTag = useMemo(() => {
    const groups = new Map<string, OpenApiEndpoint[]>();
    for (const ep of filteredEndpoints) {
      const list = groups.get(ep.tag) || [];
      list.push(ep);
      groups.set(ep.tag, list);
    }
    return Array.from(groups.entries());
  }, [filteredEndpoints]);

  const activeEndpoint =
    openApiEndpoints.find((ep) => ep.id === selectedEndpointId) || filteredEndpoints[0] || null;

  const activeEndpointCode = useMemo(() => {
    if (!activeEndpoint) return '';
    const hasBody = ['POST', 'PUT', 'PATCH'].includes(activeEndpoint.method);
    const fullUrl = `${originBase}${activeEndpoint.path}`;
    if (refLang === 'curl') {
      return hasBody
        ? `curl -X ${activeEndpoint.method} "${fullUrl}" \\\n  -H "Authorization: Bearer oz_live_your_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`
        : `curl -X ${activeEndpoint.method} "${fullUrl}" \\\n  -H "Authorization: Bearer oz_live_your_key"`;
    }
    if (refLang === 'typescript') {
      return `const res = await fetch("${fullUrl}", {\n  method: "${activeEndpoint.method}",\n  headers: {\n    Authorization: \`Bearer \${process.env.ORIGINZERO_API_KEY}\`,\n    "Content-Type": "application/json",\n  },${hasBody ? `\n  body: JSON.stringify({}),` : ''}\n});\nconst data = await res.json();`;
    }
    return `import os, requests\n\nresp = requests.request(\n    "${activeEndpoint.method}",\n    "${fullUrl}",\n    headers={"Authorization": f"Bearer {os.environ['ORIGINZERO_API_KEY']}"},${hasBody ? `\n    json={},` : ''}\n    timeout=30,\n)\nprint(resp.json())`;
  }, [activeEndpoint, originBase, refLang]);

  const workflows = useMemo(() => WORKFLOW_EXAMPLES(originBase), [originBase]);
  const activeWorkflow = workflows.find((w) => w.id === selectedWorkflowId) || workflows[0];

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Developer Portal · API"
        title="Developer Portal & Interactive Playground"
        subline="Execute live API calls, browse the live OpenAPI 3.1 explorer, and copy TypeScript / Python SDK workflows."
        actions={
          <div className="flex flex-wrap items-center gap-1 rounded-none border border-oz-ink bg-white p-1">
            {(
              [
                { id: 'playground', label: 'Live Playground', icon: Play },
                { id: 'reference', label: 'OpenAPI 3.1 Explorer', icon: Code2 },
                { id: 'guides', label: 'Workflows & Guides', icon: BookOpen },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = portalTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPortalTab(t.id)}
                  className={cn(
                    'inline-flex min-h-[34px] items-center gap-1.5 rounded-none px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap',
                    active
                      ? 'bg-oz-ink text-white'
                      : 'text-oz-ink/70 hover:text-oz-ink hover:bg-oz-stone'
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate('/api')}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-none px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-oz-indigo hover:bg-oz-stone transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>All Endpoints</span>
              <ArrowUpRight className="size-3.5" />
            </button>
          </div>
        }
      />

      {/* TAB 1: LIVE INTERACTIVE PLAYGROUND */}
      {portalTab === 'playground' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-border bg-oz-mist px-4 py-3 text-xs">
            <span className="text-muted-foreground">
              Want to test Knowledge Spaces, Vault uploads, Hybrid Search, Workspace Chat, or GIE live?
            </span>
            <button
              type="button"
              onClick={() => navigate('/api?endpoint=retrieval-search')}
              className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-oz-indigo hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>Open Full API Explorer</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="rounded-none border border-oz-ink bg-oz-stone p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Retrieval Escalation Pipeline
              </span>
              {result?.selectedLayer && (
                <span className="font-mono text-[11px] font-semibold text-oz-indigo">
                  Resolved via {String(result.selectedLayer).toUpperCase()}
                </span>
              )}
            </div>
            <AnimatedBeam
              activeIndex={
                result?.selectedLayer === 'live_browser'
                  ? 3
                  : result?.selectedLayer === 'edge_feed_upgrade'
                    ? 2
                    : result?.selectedLayer === 'lite_feed' || result?.selectedLayer === 'lite_http'
                      ? 1
                      : result?.selectedLayer === 'ghost_cache' || result?.selectedLayer === 'ghost_revalidated'
                        ? 0
                        : undefined
              }
              nodes={[
                { id: 'ghost', label: 'Cache', detail: 'Saved lookup' },
                { id: 'lite', label: 'Direct fetch', detail: 'Standard HTTP' },
                { id: 'edge', label: 'Quality check', detail: 'Score & upgrade' },
                { id: 'live', label: 'Browser', detail: 'JS rendering' },
              ]}
            />
          </div>

          <div className="rounded-none border border-oz-ink bg-card p-6">
            <form onSubmit={handleExecute} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label htmlFor="dash-pg-url" className="mb-1.5 block text-xs font-medium text-foreground">
                    Target URL
                  </label>
                  <input
                    id="dash-pg-url"
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="min-h-[42px] w-full rounded-none border border-border bg-card px-3.5 py-2.5 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label htmlFor="dash-pg-policy" className="mb-1.5 block text-xs font-medium text-foreground">
                    Policy
                  </label>
                  <select
                    id="dash-pg-policy"
                    value={policy}
                    onChange={(e) => setPolicy(e.target.value as any)}
                    className="min-h-[42px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
                  >
                    <option value="balanced">balanced</option>
                    <option value="lowest_cost">lowest_cost</option>
                    <option value="lowest_latency">lowest_latency</option>
                    <option value="max_freshness">max_freshness</option>
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label htmlFor="dash-pg-maxage" className="mb-1.5 block text-xs font-medium text-foreground">
                    maxAgeSeconds
                  </label>
                  <input
                    id="dash-pg-maxage"
                    type="number"
                    min={0}
                    max={86400}
                    value={maxAgeSeconds}
                    onChange={(e) => setMaxAgeSeconds(e.target.value)}
                    className="min-h-[42px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label htmlFor="dash-pg-project" className="mb-1.5 block text-xs font-medium text-foreground">
                    Project Scope
                  </label>
                  <select
                    id="dash-pg-project"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="min-h-[42px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-oz-indigo focus:ring-2 focus:ring-oz-indigo/15 focus:outline-none transition-all"
                  >
                    <option value="">Workspace default</option>
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
                <div className="flex flex-wrap items-center gap-5 text-xs text-foreground">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bypassCache}
                      onChange={(e) => setBypassCache(e.target.checked)}
                      className="accent-oz-indigo"
                    />
                    <span>Bypass cache</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowBrowser}
                      onChange={(e) => setAllowBrowser(e.target.checked)}
                      className="accent-oz-indigo"
                    />
                    <span>Allow real browser</span>
                  </label>
                </div>

                <Button type="submit" disabled={loading} className="min-h-[42px] cursor-pointer">
                  {loading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
                  <span>{loading ? 'Executing...' : 'Execute Request'}</span>
                </Button>
              </div>
            </form>
          </div>

          <div className="overflow-hidden rounded-none border border-oz-ink bg-oz-ink">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-oz-white/15 bg-oz-ink px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                {(['curl', 'typescript', 'python'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSnippetLang(lang)}
                    className={cn(
                      'rounded-none px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer',
                      snippetLang === lang
                        ? 'bg-oz-indigo text-white'
                        : 'text-slate-400 hover:bg-oz-ink hover:text-slate-100'
                    )}
                  >
                    {lang}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleCopySnippet()}
                className="inline-flex items-center gap-1.5 rounded-none border border-oz-white/15 bg-oz-ink px-3 py-1 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white cursor-pointer whitespace-nowrap"
              >
                {copiedSnippet ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                <span>{copiedSnippet ? 'Copied' : `Copy ${snippetLang}`}</span>
              </button>
            </div>
            <pre className="overflow-x-auto p-5 font-mono text-xs leading-relaxed text-slate-100">
              {snippets[snippetLang]}
            </pre>
          </div>

          {errorDetail && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-none border border-red-200 bg-red-50/80 p-4 font-mono text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
              <div>
                <div className="font-semibold">
                  {errorDetail.status ? `HTTP ${errorDetail.status}` : 'REQUEST_FAILED'}
                  {errorDetail.code ? ` · ${errorDetail.code}` : ''}
                </div>
                <p className="mt-1 text-red-800/80">{errorDetail.message}</p>
              </div>
            </div>
          )}

          {result && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border overflow-hidden rounded-none border border-border bg-card font-mono text-xs sm:grid-cols-6">
                <div className="p-3.5">
                  <div className="text-muted-foreground">HTTP Status</div>
                  <div className="mt-1 font-semibold tabular-nums text-emerald-700">{result.httpStatus}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-muted-foreground">Outcome</div>
                  <div className="mt-1 font-semibold text-foreground">{result.resultStatus || 'success'}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-muted-foreground">Selected Layer</div>
                  <div className="mt-1.5">
                    <TierBadge label={result.selectedLayer} />
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-muted-foreground">Cache Status</div>
                  <div className="mt-1 font-semibold text-foreground">{result.cacheStatus}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-muted-foreground">Latency</div>
                  <div className="mt-1 font-semibold tabular-nums text-foreground">{result.latencyMs} ms</div>
                </div>
                <div className="p-3.5">
                  <div className="text-muted-foreground">Quality Score</div>
                  <div className="mt-1 font-semibold tabular-nums text-oz-indigo">
                    {result.qualityScore}/100
                  </div>
                </div>
              </div>

              <div className="rounded-none border border-border bg-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/50 px-5 py-3">
                  <div className="flex items-center gap-2">
                    {(['markdown', 'json', 'trace'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setOutputTab(tab)}
                        className={cn(
                          'rounded-none px-3 py-1 font-mono text-xs font-medium transition-colors cursor-pointer',
                          outputTab === tab
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:bg-card hover:text-foreground'
                        )}
                      >
                        {tab === 'markdown' ? 'Markdown' : tab === 'json' ? 'Structured JSON' : 'Pipeline Trace'}
                      </button>
                    ))}
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">{result.requestId}</span>
                </div>

                <div className="p-5">
                  {outputTab === 'markdown' && (
                    <pre className="max-h-[420px] overflow-y-auto rounded-none border border-oz-white/15 bg-oz-ink p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-100">
                      {result.markdown || '(Empty response)'}
                    </pre>
                  )}
                  {outputTab === 'json' && (
                    <pre className="max-h-[420px] overflow-y-auto rounded-none border border-oz-white/15 bg-oz-ink p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-emerald-300">
                      {JSON.stringify(result.structuredJson, null, 2)}
                    </pre>
                  )}
                  {outputTab === 'trace' && (
                    <div className="space-y-4 font-mono text-xs">
                      <div className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-mist p-3.5 text-foreground">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Routing Decision
                        </div>
                        {result.reason}
                      </div>
                      <Timeline
                        items={(result.steps || []).map((s: any, idx: number) => ({
                          id: `${s.stage}-${idx}`,
                          tone: s.outcome === 'hit' ? 'lime' : s.outcome === 'error' ? 'danger' : 'indigo',
                          title: s.stage,
                          timestamp: `${s.outcome} · ${s.durationMs} ms`,
                          description: s.detail,
                        }))}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SCALAR-INSPIRED 3-COLUMN OPENAPI 3.1 EXPLORER */}
      {portalTab === 'reference' && (
        <div className="grid grid-cols-1 gap-4 rounded-none border border-border bg-card overflow-hidden lg:grid-cols-12">
          {/* Column 1: Endpoint Navigator */}
          <div className="border-b border-border bg-oz-mist p-4 lg:col-span-4 lg:border-r lg:border-b-0 max-h-[680px] overflow-y-auto">
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={apiSearch}
                onChange={(e) => setApiSearch(e.target.value)}
                placeholder="Filter endpoints or tags..."
                className="w-full rounded-none border border-border bg-white py-2 pr-3 pl-8 font-mono text-xs text-foreground focus:border-oz-indigo focus:outline-none"
              />
            </div>

            {openApiLoading ? (
              <div className="py-12 text-center font-mono text-xs text-muted-foreground">
                Loading live /openapi.json...
              </div>
            ) : (
              <div className="space-y-4">
                {endpointsByTag.map(([tag, eps]) => (
                  <div key={tag}>
                    <div className="px-1.5 pb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {tag}
                    </div>
                    <div className="space-y-0.5">
                      {eps.map((ep) => {
                        const active = activeEndpoint?.id === ep.id;
                        return (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => setSelectedEndpointId(ep.id)}
                            className={cn(
                              'flex w-full items-center gap-2 rounded-none px-2 py-1.5 text-left font-mono text-[11px] transition-colors cursor-pointer',
                              active
                                ? 'bg-primary text-primary-foreground'
                                : 'text-foreground hover:bg-white'
                            )}
                          >
                            <span
                              className={cn(
                                'w-11 shrink-0 font-semibold',
                                active
                                  ? 'text-indigo-200'
                                  : ep.method === 'GET'
                                    ? 'text-emerald-700'
                                    : ep.method === 'POST'
                                      ? 'text-oz-indigo'
                                      : 'text-amber-700'
                              )}
                            >
                              {ep.method}
                            </span>
                            <span className="truncate">{ep.path}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Column 2 & 3: Endpoint Spec & Generated Client Examples */}
          <div className="p-6 lg:col-span-8 space-y-6">
            {activeEndpoint ? (
              <>
                <div className="border-b border-border pb-4">
                  <div className="font-mono text-xs text-oz-indigo">{activeEndpoint.tag}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold uppercase text-foreground">
                      {activeEndpoint.method}
                    </span>
                    <code className="font-mono text-sm font-semibold text-foreground">
                      {activeEndpoint.path}
                    </code>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-foreground">
                    {activeEndpoint.summary}
                  </h3>
                  {activeEndpoint.description && (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {activeEndpoint.description}
                    </p>
                  )}
                </div>

                {activeEndpoint.parameters && activeEndpoint.parameters.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                      Parameters
                    </h4>
                    <div className="divide-y divide-border rounded-none border border-border font-mono text-xs">
                      {activeEndpoint.parameters.map((p) => (
                        <div key={p.name} className="flex items-center justify-between px-3 py-2">
                          <span>
                            <span className="font-semibold text-foreground">{p.name}</span>{' '}
                            <span className="text-muted-foreground">({p.in})</span>
                          </span>
                          <span className="text-muted-foreground">
                            {String(p.schema?.type || 'string')}
                            {p.required ? ' · required' : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <h4 className="font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                    Response Codes
                  </h4>
                  <div className="divide-y divide-border rounded-none border border-border font-mono text-xs">
                    {Object.entries(activeEndpoint.responses).map(([code, r]) => (
                      <div key={code} className="flex items-center justify-between px-3 py-2">
                        <span className="font-semibold text-foreground">HTTP {code}</span>
                        <span className="text-muted-foreground">{r.description || 'Success'}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="overflow-hidden rounded-none border border-oz-white/15 bg-oz-ink">
                  <div className="flex items-center justify-between border-b border-oz-white/15 bg-oz-ink px-4 py-2">
                    <div className="flex items-center gap-1.5">
                      {(['curl', 'typescript', 'python'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setRefLang(lang)}
                          className={cn(
                            'rounded-none px-2.5 py-1 font-mono text-[11px] font-medium cursor-pointer',
                            refLang === lang ? 'bg-oz-indigo text-white' : 'text-slate-400 hover:text-white'
                          )}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                    <a
                      href="/openapi.json"
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-slate-300 hover:text-white underline"
                    >
                      /openapi.json
                    </a>
                  </div>
                  <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-slate-100">
                    {activeEndpointCode}
                  </pre>
                </div>
              </>
            ) : (
              <div className="py-12 text-center font-mono text-xs text-muted-foreground">
                Select an endpoint from the left OpenAPI navigator.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: WORKFLOW EXAMPLES & DEVELOPER GUIDES */}
      {portalTab === 'guides' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 rounded-none border border-border bg-card p-6 lg:grid-cols-12">
            <div className="space-y-1.5 lg:col-span-4">
              <div className="pb-2 font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                8 Core API Workflows
              </div>
              {workflows.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => setSelectedWorkflowId(wf.id)}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-none border px-3 py-2.5 text-left text-xs transition-colors cursor-pointer',
                    activeWorkflow.id === wf.id
                      ? 'border-oz-indigo bg-oz-stone font-semibold text-foreground'
                      : 'border-transparent hover:bg-secondary/60 text-muted-foreground'
                  )}
                >
                  <Terminal className="mt-0.5 size-3.5 shrink-0 text-oz-indigo" />
                  <span>{wf.title}</span>
                </button>
              ))}
            </div>

            <div className="lg:col-span-8 space-y-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-foreground">{activeWorkflow.title}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{activeWorkflow.description}</p>
              </div>
              <div className="overflow-hidden rounded-none border border-oz-white/15 bg-oz-ink">
                <div className="flex items-center justify-between border-b border-oz-white/15 bg-oz-ink px-4 py-2">
                  <div className="flex items-center gap-1.5">
                    {(['curl', 'typescript', 'python'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setWorkflowLang(lang)}
                        className={cn(
                          'rounded-none px-2.5 py-1 font-mono text-[11px] font-medium cursor-pointer',
                          workflowLang === lang ? 'bg-oz-indigo text-white' : 'text-slate-400 hover:text-white'
                        )}
                      >
                        {lang}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(activeWorkflow[workflowLang]);
                      setCopiedWorkflow(true);
                      setTimeout(() => setCopiedWorkflow(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-300 hover:text-white cursor-pointer"
                  >
                    {copiedWorkflow ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                    <span>{copiedWorkflow ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-slate-100">
                  {activeWorkflow[workflowLang]}
                </pre>
              </div>
              <div className="font-mono text-[11px] text-muted-foreground">
                Official SDK clients: <code className="text-foreground">sdk/typescript/originzeroClient.ts</code> &amp;{' '}
                <code className="text-foreground">sdk/python/originzero_client.py</code>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-none border border-border bg-card p-6 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-foreground">
                Authentication &amp; Idempotency
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Authenticate all SDK requests with <code className="font-mono text-foreground">Authorization: Bearer oz_live_...</code> or{' '}
                <code className="font-mono text-foreground">X-API-Key</code>. Pass <code className="font-mono text-foreground">Idempotency-Key</code> on metered events to prevent duplicate billing during network retries.
              </p>
            </div>

            <div className="rounded-none border border-border bg-card p-6 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-foreground">
                Rate Limits &amp; Webhook Verification
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Every response includes <code className="font-mono text-foreground">X-RateLimit-Limit</code>,{' '}
                <code className="font-mono text-foreground">X-RateLimit-Remaining</code>, and <code className="font-mono text-foreground">X-RateLimit-Reset</code>. Payment and connector webhooks verify HMAC-SHA256 signatures with timestamp replay protection.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
