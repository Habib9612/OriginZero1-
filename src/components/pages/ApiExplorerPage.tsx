import { Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';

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
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="OPENAPI 3.1 & REST REFERENCE"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'API Explorer' },
          ]}
          title="Interactive API Explorer"
          subline="Explore live request schemas, parameters, and responses for Web Intelligence, Raw Vault, Knowledge Spaces, Hybrid Retrieval, BYOM, and Billing."
        >
          <a
            href="/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
          >
            <span>Download OpenAPI Spec</span>
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </PageHero>

        <PageSection tone="white">
          <SectionReveal>
            <div className="grid gap-8 lg:grid-cols-12">
              {/* Endpoints Sidebar */}
              <div className="lg:col-span-4 space-y-2 min-w-0">
                <p className="m-0 px-2 pb-1 text-xs font-semibold uppercase tracking-[0.12em] text-oz-muted">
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
                          'w-full flex items-center justify-between rounded-none px-3 py-2.5 text-left transition-colors cursor-pointer border',
                          isSelected
                            ? 'bg-oz-indigo text-oz-white border-oz-indigo'
                            : 'border-transparent text-oz-muted hover:bg-oz-stone hover:text-oz-ink'
                        )}
                      >
                        <div className="min-w-0 truncate">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                'font-mono text-[11px] font-bold',
                                isSelected
                                  ? 'text-oz-lime'
                                  : ep.method === 'POST' ? 'text-oz-indigo' : 'text-success'
                              )}
                            >
                              {ep.method}
                            </span>
                            <span className="text-xs font-medium truncate">{ep.path}</span>
                          </div>
                          <p className={cn('m-0 mt-0.5 text-[11px] truncate', isSelected ? 'text-oz-white/80' : 'text-oz-muted/80')}>
                            {ep.title}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Endpoint Viewer */}
              <div className="min-w-0 lg:col-span-8 rounded-none border border-oz-line bg-oz-white p-6 sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-oz-line pb-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={cn(
                          'font-mono text-xs font-bold rounded-none px-2 py-0.5 border',
                          selectedEndpoint.method === 'POST'
                            ? 'border-oz-violet-soft bg-oz-stone text-oz-indigo'
                            : 'border-success/30 bg-success/10 text-success'
                        )}
                      >
                        {selectedEndpoint.method}
                      </span>
                      <span className="font-mono text-sm font-semibold text-oz-ink break-all">
                        {selectedEndpoint.path}
                      </span>
                    </div>
                    <h2 className="m-0 mt-2 text-lg font-semibold text-oz-ink">{selectedEndpoint.title}</h2>
                    <p className="m-0 mt-1 text-xs text-oz-muted">{selectedEndpoint.description}</p>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyCurl}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white cursor-pointer"
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>{copied ? 'Copied cURL' : 'Copy cURL'}</span>
                  </button>
                </div>

                <div className="mt-6 space-y-6">
                  {selectedEndpoint.requestBody && (
                    <div>
                      <p className="m-0 text-xs font-semibold uppercase tracking-[0.1em] text-oz-ink">
                        Request Body
                      </p>
                      <pre className="m-0 mt-2 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs text-oz-stone">
                        <code>{selectedEndpoint.requestBody}</code>
                      </pre>
                    </div>
                  )}

                  <div>
                    <p className="m-0 text-xs font-semibold uppercase tracking-[0.1em] text-success">
                      Response Payload (200 OK)
                    </p>
                    <pre className="m-0 mt-2 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs text-oz-stone">
                      <code>{selectedEndpoint.responseBody}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
