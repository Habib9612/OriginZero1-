import {useState} from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FolderKanban,
  Key,
  Play,
  RefreshCw,
} from 'lucide-react';
import {Button} from '@/src/components/ui/button';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {ProjectSummary} from '@/src/components/dashboard/types';

interface OnboardingFlowProps {
  existingProjects: ProjectSummary[];
  onComplete: () => Promise<void>;
  onDismissToDashboard?: () => void;
}

export function OnboardingFlow({
  existingProjects,
  onComplete,
  onDismissToDashboard,
}: OnboardingFlowProps) {
  const initialProject = existingProjects[0] ?? null;
  const [step, setStep] = useState<1 | 2 | 3>(initialProject ? 2 : 1);

  // Step 1: Project
  const [projectName, setProjectName] = useState('Default Retrieval Project');
  const [environment, setEnvironment] = useState<'development' | 'production'>('development');
  const [createdProject, setCreatedProject] = useState<ProjectSummary | null>(initialProject);
  const [copiedProjectId, setCopiedProjectId] = useState(false);

  // Step 2: API Key
  const [keyLabel, setKeyLabel] = useState('Primary Agent Key');
  const [issuedKey, setIssuedKey] = useState<{
    keyId: string;
    apiKey: string;
    keyPrefix: string;
    environment: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Step 3: Real Request
  const [targetUrl, setTargetUrl] = useState('https://example.com');
  const [policy, setPolicy] = useState<'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness'>('balanced');
  const [retrievalResult, setRetrievalResult] = useState<any>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const originBase =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';

  const curlSnippet = `curl -X POST "${originBase}/api/retrieve" \\
  -H "Authorization: Bearer ${issuedKey?.apiKey || 'oz_test_your_api_key'}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"${targetUrl}","policy":"${policy}"}'`;

  const handleCopy = async (text: string, setCopied: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{project: ProjectSummary}>('/api/projects', {
        method: 'POST',
        body: {name: projectName, environment},
      });
      setCreatedProject(res.project);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create project.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createdProject) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/keys', {
        method: 'POST',
        body: {
          label: keyLabel,
          projectId: createdProject.projectId,
          environment: createdProject.environment,
        },
      });
      setIssuedKey({
        keyId: res.keyId,
        apiKey: res.apiKey,
        keyPrefix: res.keyPrefix,
        environment: res.environment,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create API key.');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteTestRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    setRetrievalResult(null);
    try {
      // Authenticate via issued key in-memory if present (ties request to apiKeyId + projectId) or active workspace session
      const headers: Record<string, string> = {};
      if (issuedKey?.apiKey) {
        headers.Authorization = `Bearer ${issuedKey.apiKey}`;
      }
      const res = await apiRequest<any>('/api/retrieve', {
        method: 'POST',
        headers,
        body: {
          url: targetUrl,
          policy,
          ...(createdProject ? {projectId: createdProject.projectId} : {}),
        },
      });
      setRetrievalResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval request failed.');
    } finally {
      setLoading(false);
    }
  };

  const stepsMeta = [
    {num: 1, title: 'Create Project', icon: FolderKanban},
    {num: 2, title: 'Generate API Key', icon: Key},
    {num: 3, title: 'First Real Request', icon: Play},
  ] as const;

  return (
    <div className="mx-auto max-w-3xl py-6 px-4 sm:py-10">
      <div className="rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 sm:p-10">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EAEAEA] pb-6">
          <div>
            <p className="font-mono text-[11px] font-medium tracking-[0.14em] text-[#6B7280] uppercase">
              Workspace Setup · Step {step} of 3
            </p>
            <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#111111] sm:text-3xl">
              Welcome to OriginZero
            </h1>
            <p className="mt-1.5 text-sm text-[#6B7280]">
              Your infrastructure for intelligent web retrieval. Complete these three steps to verify your pipeline end-to-end.
            </p>
          </div>
          {onDismissToDashboard && (
            <button
              type="button"
              onClick={onDismissToDashboard}
              className="text-xs font-medium text-[#6B7280] hover:text-[#111111] cursor-pointer"
            >
              Explore Console
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {stepsMeta.map((item) => {
            const Icon = item.icon;
            const active = step === item.num;
            const done =
              (item.num === 1 && Boolean(createdProject) && step > 1) ||
              (item.num === 2 && Boolean(issuedKey) && step > 2) ||
              (item.num === 3 && Boolean(retrievalResult));
            return (
              <div
                key={item.num}
                className={cn(
                  'flex items-center gap-3 rounded-xl border p-3.5 transition-colors',
                  active
                    ? 'border-[#111111] bg-[#F7F7F7]'
                    : done
                      ? 'border-[#EAEAEA] bg-[#FFFFFF]'
                      : 'border-[#EAEAEA] bg-[#FFFFFF] opacity-65'
                )}
              >
                <div
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg border text-xs font-mono font-semibold',
                    done || active
                      ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
                      : 'border-[#EAEAEA] bg-[#FFFFFF] text-[#6B7280]'
                  )}
                >
                  {done ? <Check className="size-3.5" /> : item.num}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                    <Icon className="size-3.5 shrink-0 text-[#6B7280]" />
                    <span className="truncate">{item.title}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-3.5 text-xs text-[#111111]"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* STEP 1 */}
        {step === 1 && (
          <form onSubmit={handleCreateProject} className="mt-8 space-y-5">
            <div>
              <label htmlFor="onb-proj-name" className="mb-1.5 block text-xs font-medium text-[#111111]">
                Project Name
              </label>
              <input
                id="onb-proj-name"
                type="text"
                required
                minLength={2}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. Production Research Agent"
                className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-4 py-2.5 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-2 block text-xs font-medium text-[#111111]">Environment</span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(['development', 'production'] as const).map((env) => (
                  <button
                    key={env}
                    type="button"
                    onClick={() => setEnvironment(env)}
                    className={cn(
                      'rounded-xl border p-4 text-left transition-colors cursor-pointer',
                      environment === env
                        ? 'border-[#111111] bg-[#F7F7F7]'
                        : 'border-[#EAEAEA] bg-[#FFFFFF] hover:border-[#111111]/40'
                    )}
                  >
                    <div className="font-mono text-xs font-semibold uppercase text-[#111111]">
                      {env}
                    </div>
                    <p className="mt-1 text-xs text-[#6B7280]">
                      {env === 'development'
                        ? 'Scoped for local testing, playground verification, and staging.'
                        : 'Scoped for production workloads and live agent traffic.'}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button type="submit" disabled={loading} className="cursor-pointer">
                {loading ? <RefreshCw className="size-4 animate-spin" /> : null}
                <span>Create Project</span>
                <ArrowRight className="size-4" />
              </Button>
            </div>
          </form>
        )}

        {/* STEP 2 */}
        {step === 2 && createdProject && (
          <div className="mt-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4">
              <div>
                <div className="text-xs font-semibold text-[#111111]">
                  Project Created: {createdProject.name}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[#6B7280]">
                  ID: {createdProject.projectId} · {createdProject.environment}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(createdProject.projectId, setCopiedProjectId)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
              >
                {copiedProjectId ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copiedProjectId ? 'Copied ID' : 'Copy Project ID'}</span>
              </button>
            </div>

            {!issuedKey ? (
              <form onSubmit={handleCreateKey} className="space-y-4">
                <div>
                  <label htmlFor="onb-key-label" className="mb-1.5 block text-xs font-medium text-[#111111]">
                    First API Key Name
                  </label>
                  <input
                    id="onb-key-label"
                    type="text"
                    required
                    minLength={2}
                    value={keyLabel}
                    onChange={(e) => setKeyLabel(e.target.value)}
                    placeholder="e.g. Agent CLI Key"
                    className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-4 py-2.5 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={loading} className="cursor-pointer">
                    {loading ? <RefreshCw className="size-4 animate-spin" /> : <Key className="size-4" />}
                    <span>Generate API Key</span>
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-5">
                <div className="rounded-xl border border-[#111111]/30 bg-[#F7F7F7] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#111111]">
                      Copy your API key now — it will not be shown in full again.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(issuedKey.apiKey, setCopiedKey)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
                    >
                      {copiedKey ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      <span>{copiedKey ? 'Copied Key' : 'Copy API Key'}</span>
                    </button>
                  </div>
                  <div className="mt-2.5 select-all break-all rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3 font-mono text-xs text-[#111111]">
                    {issuedKey.apiKey}
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-xs font-medium text-[#111111]">
                      Verified API Request Example (POST /api/retrieve)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(curlSnippet, setCopiedCurl)}
                      className="inline-flex items-center gap-1 text-xs text-[#6B7280] hover:text-[#111111] cursor-pointer"
                    >
                      {copiedCurl ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4 font-mono text-xs leading-relaxed text-[#111111]">
                    {curlSnippet}
                  </pre>
                </div>

                <div className="flex justify-end">
                  <Button type="button" onClick={() => setStep(3)} className="cursor-pointer">
                    <span>Continue to Live Request Test</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 3 */}
        {step === 3 && (
          <div className="mt-8 space-y-6">
            <form onSubmit={handleExecuteTestRequest} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <div className="sm:col-span-8">
                  <label htmlFor="onb-url" className="mb-1.5 block text-xs font-medium text-[#111111]">
                    Target URL
                  </label>
                  <input
                    id="onb-url"
                    type="url"
                    required
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="onb-policy" className="mb-1.5 block text-xs font-medium text-[#111111]">
                    Routing Policy
                  </label>
                  <select
                    id="onb-policy"
                    value={policy}
                    onChange={(e) => setPolicy(e.target.value as any)}
                    className="w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  >
                    <option value="balanced">balanced</option>
                    <option value="lowest_cost">lowest_cost</option>
                    <option value="lowest_latency">lowest_latency</option>
                    <option value="max_freshness">max_freshness</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-[#6B7280]">
                  Runs a live backend retrieval through GHOST → LITE → EDGE → LIVE and records it to your workspace.
                </span>
                <Button type="submit" disabled={loading} className="cursor-pointer">
                  {loading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
                  <span>{loading ? 'Retrieving...' : 'Run First Retrieval'}</span>
                </Button>
              </div>
            </form>

            {retrievalResult && (
              <div className="space-y-4 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
                    <CheckCircle2 className="size-4 text-[#111111]" />
                    <span>Retrieval Verified &amp; Recorded</span>
                  </div>
                  <span className="font-mono text-xs text-[#6B7280]">
                    {retrievalResult.requestId}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3">
                    <div className="text-[#6B7280]">Layer</div>
                    <div className="mt-1 font-semibold text-[#111111]">{retrievalResult.selectedLayer}</div>
                  </div>
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3">
                    <div className="text-[#6B7280]">Cache</div>
                    <div className="mt-1 font-semibold text-[#111111]">{retrievalResult.cacheStatus}</div>
                  </div>
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3">
                    <div className="text-[#6B7280]">Latency</div>
                    <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                      {retrievalResult.latencyMs} ms
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] p-3">
                    <div className="text-[#6B7280]">Quality</div>
                    <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                      {retrievalResult.qualityScore}/100
                    </div>
                  </div>
                </div>

                {Array.isArray(retrievalResult.steps) && retrievalResult.steps.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-mono text-[11px] font-medium uppercase text-[#6B7280]">
                      Pipeline Decision Trace
                    </div>
                    {retrievalResult.steps.map((s: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-2 font-mono text-xs"
                      >
                        <span className="font-medium text-[#111111]">{s.stage}</span>
                        <span className="text-[#6B7280]">
                          {s.outcome} · {s.durationMs} ms
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <Button
                    type="button"
                    onClick={() => void onComplete()}
                    className="cursor-pointer"
                  >
                    <span>Setup Complete — Enter Dashboard</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
