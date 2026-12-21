import { ArrowRight, Code, Copy, ExternalLink, Play, Terminal } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

interface Endpoint {
  method: 'GET' | 'POST' | 'DELETE' | 'PUT';
  path: string;
  category: string;
  title: string;
  description: string;
  requestBody?: string;
  responseBody: string;
}

const ENDPOINTS: Endpoint[] = [
  {
    method: 'POST',
    path: '/api/retrieve',
    category: 'Web Intelligence',
    title: 'Retrieve Web Page',
    description: 'Multi-layer extraction across GHOST cache, direct HTTP, offline rescue, and LIVE browser sandboxes.',
    requestBody: JSON.stringify({ url: 'https://docs.example.org', policy: 'balanced', allowBrowser: true }, null, 2),
    responseBody: JSON.stringify({ selectedLayer: 'ghost', httpStatus: 304, cacheStatus: 'HIT', markdown: '# Overview\n...' }, null, 2),
  },
  {
    method: 'GET',
    path: '/api/model-intelligence/connectors',
    category: 'Model Intelligence',
    title: 'List Universal Connectors',
    description: 'Fetch all configured connectors (Notion, Slack, Drive, Postgres, GitHub) and their sync status.',
    responseBody: JSON.stringify([{ id: 'conn_1', name: 'Notion Specs', type: 'notion', status: 'active', syncedArtifactsCount: 42 }], null, 2),
  },
  {
    method: 'POST',
    path: '/api/model-intelligence/vault/artifacts',
    category: 'Model Intelligence',
    title: 'Upload Artifact to Vault',
    description: 'Content-addressed upload with SHA-256 calculation, MIME verification, and automated chunking.',
    requestBody: 'multipart/form-data [file=document.pdf, spaceId=spc_1]',
    responseBody: JSON.stringify({ artifactId: 'art_881', sha256: '9b12a...ef', mimeType: 'application/pdf', chunksCount: 14 }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/model-intelligence/spaces',
    category: 'Model Intelligence',
    title: 'Create Governed Knowledge Space',
    description: 'Establish a zero-trust document space with RBAC policies, PII auto-redaction, and training consent.',
    requestBody: JSON.stringify({ name: 'Compliance Records', trainingConsent: false, piiRedaction: { enabled: true } }, null, 2),
    responseBody: JSON.stringify({ spaceId: 'spc_comp', name: 'Compliance Records', trainingConsent: false }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/model-intelligence/retrieval/query',
    category: 'Model Intelligence',
    title: 'Hybrid Retrieval Query',
    description: 'Fuses BM25 lexical keyword search with dense vector similarity via Reciprocal Rank Fusion (RRF).',
    requestBody: JSON.stringify({ spaceId: 'spc_comp', query: 'What is the data retention window?', topK: 5 }, null, 2),
    responseBody: JSON.stringify({ query: 'What is the data retention window?', results: [{ chunkId: 'chk_9', score: 0.033, text: '...' }] }, null, 2),
  },
  {
    method: 'POST',
    path: '/api/model-intelligence/workspace/chat',
    category: 'Model Intelligence',
    title: 'Grounded Assistant Inference',
    description: 'Multi-turn chat with mandatory citation footnotes and confidence-based abstention.',
    requestBody: JSON.stringify({ spaceId: 'spc_comp', model: 'claude-3-5-sonnet', prompt: 'Summarize retention rules.' }, null, 2),
    responseBody: JSON.stringify({ message: 'Retention period is 7 years [1].', citations: [{ id: 1, chunkId: 'chk_9' }], abstention: false }, null, 2),
  },
  {
    method: 'GET',
    path: '/api/model-intelligence/observability/overview',
    category: 'ModelOps',
    title: 'Observability & Drift Telemetry',
    description: 'Returns real-time latency percentiles, evaluation pass rates, active alerts, and token throughput.',
    responseBody: JSON.stringify({ metrics: { avgLatencyMs: 142.8, evalPassRate: 0.984, activeAlertsCount: 0 } }, null, 2),
  },
  {
    method: 'GET',
    path: '/api/commercial/usage/summary',
    category: 'Commercial & Billing',
    title: 'Usage Metering Summary',
    description: 'Returns real-time usage metrics against subscription tier quotas and current estimated billing.',
    responseBody: JSON.stringify({ plan: 'BUSINESS', monthlyTokensUsed: 1420950, storageBytesUsed: 5242880000, estimatedTotalCents: 24900 }, null, 2),
  },
];

export function ApiExplorerPage() {
  const [selectedEndpoint, setSelectedEndpoint] = useState<Endpoint>(ENDPOINTS[0]);
  const [copied, setCopied] = useState(false);
  const { navigate } = useCustomerAuth();

  const handleCopyCurl = () => {
    const isPost = selectedEndpoint.method === 'POST';
    const curl = `curl -X ${selectedEndpoint.method} "https://originzero.dev${selectedEndpoint.path}" \\
  -H "Authorization: Bearer $ORIGINZERO_API_KEY" \\
  -H "Content-Type: application/json"${isPost && selectedEndpoint.requestBody && !selectedEndpoint.requestBody.includes('multipart') ? ` \\\n  -d '${selectedEndpoint.requestBody.replace(/\n/g, '\n  ')}'` : ''}`;
    navigator.clipboard.writeText(curl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Developers</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">API Explorer</span>
          </div>

          <div className="mt-8 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
            <div className="max-w-[760px]">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
                OpenAPI 3.1 & REST Reference
              </p>
              <h1 className="mt-3 text-[clamp(2.2rem,4vw,3.4rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116]">
                Interactive API Explorer
              </h1>
              <p className="mt-4 text-base text-[#56585D]">
                Explore live request schemas, parameters, and responses for Web Intelligence, Raw Vault, Knowledge Spaces, Hybrid Retrieval, BYOM, and Billing.
              </p>
            </div>
            <a
              href="/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#101116]/20 bg-white px-4 py-2.5 text-xs font-semibold text-[#101116] hover:bg-neutral-50"
            >
              <span>Download OpenAPI Spec</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>

          <div className="mt-12 grid gap-8 lg:grid-cols-12">
            {/* Endpoints Sidebar */}
            <div className="lg:col-span-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#56585D] px-2 pb-1">
                Endpoints ({ENDPOINTS.length})
              </p>
              <div className="space-y-1">
                {ENDPOINTS.map((ep) => {
                  const isSelected = ep.path === selectedEndpoint.path && ep.method === selectedEndpoint.method;
                  return (
                    <button
                      key={ep.method + ep.path}
                      type="button"
                      onClick={() => setSelectedEndpoint(ep)}
                      className={cn(
                        'w-full flex items-center justify-between rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[#101116] text-white shadow-sm'
                          : 'text-[#56585D] hover:bg-white hover:text-[#101116]'
                      )}
                    >
                      <div className="truncate">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'font-mono text-[11px] font-bold',
                              ep.method === 'POST' ? 'text-blue-400' : 'text-emerald-400'
                            )}
                          >
                            {ep.method}
                          </span>
                          <span className="text-xs font-medium truncate">{ep.path}</span>
                        </div>
                        <p className={cn('text-[11px] truncate mt-0.5', isSelected ? 'text-white/70' : 'text-[#56585D]/80')}>
                          {ep.title}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Endpoint Viewer */}
            <div className="lg:col-span-8 rounded-2xl border border-[#101116]/10 bg-white p-6 sm:p-8 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#101116]/10 pb-5">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        'font-mono text-xs font-bold rounded px-2 py-0.5',
                        selectedEndpoint.method === 'POST'
                          ? 'bg-blue-50 text-blue-700'
                          : 'bg-emerald-50 text-emerald-700'
                      )}
                    >
                      {selectedEndpoint.method}
                    </span>
                    <span className="font-mono text-sm font-semibold text-[#101116]">
                      {selectedEndpoint.path}
                    </span>
                  </div>
                  <h3 className="mt-2 text-lg font-bold text-[#101116]">{selectedEndpoint.title}</h3>
                  <p className="mt-1 text-xs text-[#56585D]">{selectedEndpoint.description}</p>
                </div>

                <button
                  type="button"
                  onClick={handleCopyCurl}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#101116]/20 bg-white px-3 py-2 text-xs font-medium text-[#101116] hover:bg-neutral-50 cursor-pointer"
                >
                  <Copy className="size-3.5" />
                  <span>{copied ? 'Copied cURL' : 'Copy cURL'}</span>
                </button>
              </div>

              <div className="mt-6 space-y-6">
                {selectedEndpoint.requestBody && (
                  <div>
                    <p className="text-xs font-semibold text-[#101116] uppercase tracking-wider">
                      Request Body
                    </p>
                    <pre className="mt-2 overflow-x-auto rounded-xl bg-[#161618] p-4 font-mono text-xs text-[#F2F2F4]">
                      <code>{selectedEndpoint.requestBody}</code>
                    </pre>
                  </div>
                )}

                <div>
                  <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">
                    Response Payload (200 OK)
                  </p>
                  <pre className="mt-2 overflow-x-auto rounded-xl bg-[#161618] p-4 font-mono text-xs text-[#F2F2F4]">
                    <code>{selectedEndpoint.responseBody}</code>
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
