import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FolderKanban,
  Key,
  Play,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { TierBadge } from '@/src/components/shared/tier-badge';
import { cn } from '@/src/lib/utils';
import type { ProjectSummary } from '@/src/components/dashboard/types';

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
  const { user, refreshAuth } = useCustomerAuth();
  const initialProject = existingProjects[0] ?? null;
  const [step, setStep] = useState<1 | 2 | 3>(initialProject ? 2 : 1);

  // Step 1: Project
  const [projectName, setProjectName] = useState(
    initialProject?.name || 'Default Retrieval Project'
  );
  const [environment, setEnvironment] = useState<'development' | 'production'>(
    initialProject?.environment || 'development'
  );
  const [createdProject, setCreatedProject] = useState<ProjectSummary | null>(initialProject);
  const [copiedProjectId, setCopiedProjectId] = useState(false);

  // Step 2: API Key
  const [keyLabel, setKeyLabel] = useState('Primary Agent Key');
  const [keyEnv, setKeyEnv] = useState<'development' | 'production'>(
    initialProject?.environment || 'development'
  );
  const [issuedKey, setIssuedKey] = useState<{
    keyId: string;
    apiKey: string;
    keyPrefix: string;
    environment: string;
  } | null>(null);
  const [snippetLang, setSnippetLang] = useState<'curl' | 'typescript' | 'python'>('curl');
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Step 3: Real Request
  const [targetUrl, setTargetUrl] = useState('https://example.com');
  const [policy, setPolicy] = useState<
    'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness'
  >('balanced');
  const [maxAgeSeconds, setMaxAgeSeconds] = useState('');
  const [retrievalResult, setRetrievalResult] = useState<any>(null);
  const [responseTab, setResponseTab] = useState<'markdown' | 'json' | 'trace'>('markdown');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const handleResendVerification = async () => {
    setResendMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean }>(
        '/api/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.alreadyVerified) {
        await refreshAuth();
        setResendMessage('Your email is now verified.');
      } else {
        setResendMessage(
          res.sent
            ? 'Verification link sent. Open the link in your inbox, then click Refresh Status.'
            : 'Verification token generated, but outbound email delivery is not configured.'
        );
      }
    } catch (err) {
      setResendMessage(
        err instanceof Error ? err.message : 'Unable to resend verification email.'
      );
    }
  };

  const originBase =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';
  const snippetKey =
    issuedKey?.apiKey || (keyEnv === 'development' ? 'oz_test_your_api_key' : 'oz_live_your_api_key');

  const snippets = {
    curl: `curl -X POST "${originBase}/api/retrieve" \\
  -H "Authorization: Bearer ${snippetKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"${targetUrl}","policy":"${policy}"}'`,
    typescript: `const response = await fetch("${originBase}/api/retrieve", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${snippetKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "${targetUrl}",
    policy: "${policy}",
  }),
});

const data = await response.json();
console.log(data.selectedLayer, data.qualityScore, data.markdown);`,
    python: `import requests

response = requests.post(
    "${originBase}/api/retrieve",
    headers={
        "Authorization": "Bearer ${snippetKey}",
        "Content-Type": "application/json",
    },
    json={
        "url": "${targetUrl}",
        "policy": "${policy}",
    },
    timeout=30,
)
data = response.json()
print(data.get("selectedLayer"), data.get("qualityScore"))`,
  };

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
      const res = await apiRequest<{ project: ProjectSummary }>('/api/projects', {
        method: 'POST',
        body: { name: projectName, environment },
      });
      setCreatedProject(res.project);
      setKeyEnv(res.project.environment);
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
          environment: keyEnv,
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
      const headers: Record<string, string> = {};
      if (issuedKey?.apiKey) {
        headers.Authorization = `Bearer ${issuedKey.apiKey}`;
      }
      const parsedAge = maxAgeSeconds.trim() ? Number(maxAgeSeconds) : undefined;
      const res = await apiRequest<any>('/api/retrieve', {
        method: 'POST',
        headers,
        body: {
          url: targetUrl,
          policy,
          ...(parsedAge !== undefined && Number.isFinite(parsedAge)
            ? { maxAgeSeconds: Math.max(0, Math.round(parsedAge)) }
            : {}),
          ...(createdProject ? { projectId: createdProject.projectId } : {}),
        },
      });
      setRetrievalResult(res);
      setResponseTab('markdown');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval request failed.');
    } finally {
      setLoading(false);
    }
  };

  const stepsMeta = [
    { num: 1, title: 'Create Project', icon: FolderKanban },
    { num: 2, title: 'Generate API Key', icon: Key },
    { num: 3, title: 'First Real Request', icon: Play },
  ] as const;

  return (
    <div className="mx-auto max-w-3xl py-4 px-2 sm:py-8 sm:px-4">
      <div className="overflow-hidden rounded-none border border-border bg-white shadow-card">
        <div className="border-b border-border bg-oz-mist px-5 py-6 text-foreground sm:px-10 sm:py-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-accent uppercase">
                Workspace Setup · Step {step} of 3
              </p>
              <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Welcome to OriginZero
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground max-w-xl">
                Intelligence infrastructure for the AI-powered web. Complete these three steps to verify your pipeline end-to-end.
              </p>
            </div>
            {onDismissToDashboard && (
              <button
                type="button"
                onClick={onDismissToDashboard}
                className="min-h-[40px] rounded-none border border-border bg-white px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary cursor-pointer whitespace-nowrap shadow-subtle"
              >
                Explore Console
              </button>
            )}
          </div>
        </div>

        <div className="p-5 sm:p-10">
          {/* Stepper */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {stepsMeta.map((item) => {
              const Icon = item.icon;
              const active = step === item.num;
              const done =
                (item.num === 1 && Boolean(createdProject) && step > 1) ||
                (item.num === 2 && Boolean(issuedKey) && step > 2) ||
                (item.num === 3 && Boolean(retrievalResult));
              const clickable = item.num === 1 || (item.num === 2 && Boolean(createdProject)) || item.num === 3;
              return (
                <button
                  key={item.num}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    setError(null);
                    setStep(item.num);
                  }}
                  className={cn(
                    'flex items-center gap-3 rounded-none border p-3.5 text-left transition-colors cursor-pointer disabled:cursor-default',
                    active
                      ? 'border-brand-accent bg-indigo-50/60'
                      : done
                        ? 'border-emerald-200 bg-emerald-50/40 hover:border-emerald-300'
                        : 'border-border bg-card opacity-65'
                  )}
                >
                  <div
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-none border text-xs font-mono font-semibold',
                      done
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : active
                          ? 'border-brand-accent bg-brand-accent text-white'
                          : 'border-border bg-secondary text-muted-foreground'
                    )}
                  >
                    {done ? <Check className="size-3.5" /> : item.num}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Icon className={cn('size-3.5 shrink-0', active ? 'text-brand-accent' : 'text-muted-foreground')} />
                      <span className="truncate">{item.title}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {user && !user.emailVerified && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-none border border-amber-200 bg-amber-50/75 p-4 text-xs text-amber-950">
              <div>
                <span className="font-semibold">Verify your email before creating resources:</span>{' '}
                <span className="text-amber-800">
                  Check <span className="font-mono font-medium text-amber-950">{user.email}</span> and click your verification link.
                </span>
                {resendMessage && (
                  <div className="mt-1 font-mono text-[11px] text-amber-900">{resendMessage}</div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  className="min-h-[38px] rounded-none border border-amber-300 bg-card px-3 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100 cursor-pointer"
                >
                  Resend Verification
                </button>
                <button
                  type="button"
                  onClick={() => void refreshAuth()}
                  className="min-h-[38px] rounded-none border border-amber-200 bg-card px-3 py-1.5 text-xs font-medium text-amber-800 hover:text-amber-950 cursor-pointer"
                >
                  Refresh
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-6 flex items-start gap-2.5 rounded-none border border-red-200 bg-red-50 p-3.5 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1 */}
          {step === 1 && (
            <form onSubmit={handleCreateProject} className="mt-8 space-y-5">
              {createdProject && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-none bg-secondary/80 p-4 text-xs">
                  <div>
                    <span className="font-semibold text-foreground">
                      Existing Project Ready: {createdProject.name}
                    </span>
                    <div className="mt-0.5 font-mono text-muted-foreground">
                      {createdProject.projectId} · {createdProject.environment}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep(2)}
                    className="cursor-pointer min-h-[40px]"
                  >
                    <span>Use Existing Project</span>
                    <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              )}

              <div>
                <label htmlFor="onb-proj-name" className="mb-1.5 block text-xs font-medium text-foreground">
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
                  className="min-h-[44px] w-full rounded-none border border-border bg-card px-4 py-2.5 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                />
              </div>

              <div>
                <span className="mb-2 block text-xs font-medium text-foreground">Environment</span>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(['development', 'production'] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      onClick={() => setEnvironment(env)}
                      className={cn(
                        'rounded-none border p-4 text-left transition-all cursor-pointer',
                        environment === env
                          ? 'border-brand-accent bg-indigo-50/45 ring-1 ring-brand-accent/20'
                          : 'border-border bg-card hover:border-foreground/30'
                      )}
                    >
                      <div className="font-mono text-xs font-semibold uppercase text-foreground">
                        {env === 'development' ? 'Development (Test)' : 'Production (Live)'}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {env === 'development'
                          ? 'Issues oz_test_ keys scoped for local dev, staging, and playground.'
                          : 'Issues oz_live_ keys scoped for production workloads and live agents.'}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={loading} className="min-h-[44px] cursor-pointer">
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
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-none bg-secondary/80 p-4">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    Project Selected: {createdProject.name}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                    ID: {createdProject.projectId} · {createdProject.environment}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(createdProject.projectId, setCopiedProjectId)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-border bg-card px-3 py-1 text-xs font-medium text-foreground hover:border-foreground/30 cursor-pointer"
                >
                  {copiedProjectId ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                  <span>{copiedProjectId ? 'Copied ID' : 'Copy Project ID'}</span>
                </button>
              </div>

              {!issuedKey ? (
                <form onSubmit={handleCreateKey} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                    <div className="sm:col-span-8">
                      <label
                        htmlFor="onb-key-label"
                        className="mb-1.5 block text-xs font-medium text-foreground"
                      >
                        API Key Label
                      </label>
                      <input
                        id="onb-key-label"
                        type="text"
                        required
                        minLength={2}
                        value={keyLabel}
                        onChange={(e) => setKeyLabel(e.target.value)}
                        placeholder="e.g. Agent CLI Key"
                        className="min-h-[44px] w-full rounded-none border border-border bg-card px-4 py-2.5 text-sm text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="onb-key-env"
                        className="mb-1.5 block text-xs font-medium text-foreground"
                      >
                        Key Environment
                      </label>
                      <select
                        id="onb-key-env"
                        value={keyEnv}
                        onChange={(e) => setKeyEnv(e.target.value as 'development' | 'production')}
                        className="min-h-[44px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                      >
                        <option value="development">Test (oz_test_)</option>
                        <option value="production">Live (oz_live_)</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer px-2"
                    >
                      <ArrowLeft className="size-3.5" />
                      <span>Back to Project</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setStep(3)}
                        className="min-h-[44px] cursor-pointer"
                      >
                        Skip to Request Test
                      </Button>
                      <Button type="submit" disabled={loading} className="min-h-[44px] cursor-pointer">
                        {loading ? <RefreshCw className="size-4 animate-spin" /> : <Key className="size-4" />}
                        <span>Generate API Key</span>
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-none border border-emerald-200 bg-emerald-50/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-950">
                        Copy your API key now — it is hashed at rest and will not be shown in full again.
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(issuedKey.apiKey, setCopiedKey)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-emerald-300 bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-emerald-50 cursor-pointer"
                      >
                        {copiedKey ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                        <span>{copiedKey ? 'Copied Key' : 'Copy API Key'}</span>
                      </button>
                    </div>
                    <div className="mt-2.5 select-all break-all rounded-none border border-oz-white/15 bg-oz-ink p-3 font-mono text-xs text-emerald-300">
                      {issuedKey.apiKey}
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 rounded-none border border-border bg-secondary p-1">
                        {(['curl', 'typescript', 'python'] as const).map((lang) => (
                          <button
                            key={lang}
                            type="button"
                            onClick={() => setSnippetLang(lang)}
                            className={cn(
                              'rounded-none px-2.5 py-1 font-mono text-[11px] font-medium cursor-pointer transition-colors',
                              snippetLang === lang
                                ? 'bg-primary text-primary-foreground'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {lang}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy(snippets[snippetLang], setCopiedSnippet)}
                        className="inline-flex min-h-[36px] items-center gap-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer px-2"
                      >
                        {copiedSnippet ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                        <span>{copiedSnippet ? 'Copied' : `Copy ${snippetLang}`}</span>
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded-none border border-oz-white/15 bg-oz-ink p-4 font-mono text-xs leading-relaxed text-slate-100">
                      {snippets[snippetLang]}
                    </pre>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer px-2"
                    >
                      <ArrowLeft className="size-3.5" />
                      <span>Back</span>
                    </button>
                    <Button type="button" onClick={() => setStep(3)} className="min-h-[44px] cursor-pointer">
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
                  <div className="sm:col-span-6">
                    <label htmlFor="onb-url" className="mb-1.5 block text-xs font-medium text-foreground">
                      Target URL
                    </label>
                    <input
                      id="onb-url"
                      type="url"
                      required
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://example.com"
                      className="min-h-[44px] w-full rounded-none border border-border bg-card px-3.5 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label htmlFor="onb-policy" className="mb-1.5 block text-xs font-medium text-foreground">
                      Routing Policy
                    </label>
                    <select
                      id="onb-policy"
                      value={policy}
                      onChange={(e) => setPolicy(e.target.value as any)}
                      className="min-h-[44px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                    >
                      <option value="balanced">balanced</option>
                      <option value="lowest_cost">lowest_cost</option>
                      <option value="lowest_latency">lowest_latency</option>
                      <option value="max_freshness">max_freshness</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label htmlFor="onb-max-age" className="mb-1.5 block text-xs font-medium text-foreground">
                      Max Age (sec)
                    </label>
                    <input
                      id="onb-max-age"
                      type="number"
                      min={0}
                      max={86400}
                      value={maxAgeSeconds}
                      onChange={(e) => setMaxAgeSeconds(e.target.value)}
                      placeholder="Default"
                      className="min-h-[44px] w-full rounded-none border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setStep(createdProject ? 2 : 1)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer px-2"
                  >
                    <ArrowLeft className="size-3.5" />
                    <span>Back</span>
                  </button>
                  <Button type="submit" disabled={loading} className="min-h-[44px] cursor-pointer">
                    {loading ? <RefreshCw className="size-4 animate-spin" /> : <Play className="size-4" />}
                    <span>{loading ? 'Retrieving...' : 'Run First Retrieval'}</span>
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Executes live pipeline execution across GHOST → LITE → EDGE → LIVE and records telemetry to your workspace.
                </p>
              </form>

              {retrievalResult && (
                <div className="space-y-4 border-t border-border pt-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <CheckCircle2 className="size-4 text-emerald-600" />
                      <span>Retrieval Verified &amp; Recorded</span>
                    </div>
                    <span className="font-mono text-xs text-muted-foreground">
                      {retrievalResult.requestId}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border rounded-none bg-secondary/75 font-mono text-xs sm:grid-cols-4">
                    <div className="p-3">
                      <div className="text-muted-foreground">Layer</div>
                      <div className="mt-1">
                        <TierBadge label={retrievalResult.selectedLayer} />
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-muted-foreground">Cache</div>
                      <div className="mt-1 font-semibold text-foreground">
                        {retrievalResult.cacheStatus}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-muted-foreground">Latency</div>
                      <div className="mt-1 font-semibold tabular-nums text-foreground">
                        {retrievalResult.latencyMs} ms
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-muted-foreground">Quality</div>
                      <div className="mt-1 font-semibold tabular-nums text-foreground">
                        {retrievalResult.qualityScore}/100
                      </div>
                    </div>
                  </div>

                  {/* Output Tabs */}
                  <div className="flex items-center gap-1.5 border-b border-border pb-2">
                    {(
                      [
                        { id: 'markdown', label: 'Markdown Output' },
                        { id: 'json', label: 'Structured JSON' },
                        { id: 'trace', label: 'Decision Trace' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setResponseTab(tab.id)}
                        className={cn(
                          'rounded-none px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                          responseTab === tab.id
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-secondary/60 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {responseTab === 'markdown' && (
                    <pre className="max-h-56 overflow-y-auto rounded-none border border-oz-white/15 bg-oz-ink p-3.5 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                      {retrievalResult.markdown || '(No markdown returned)'}
                    </pre>
                  )}

                  {responseTab === 'json' && (
                    <pre className="max-h-56 overflow-y-auto rounded-none border border-oz-white/15 bg-oz-ink p-3.5 font-mono text-xs leading-relaxed text-slate-200">
                      {JSON.stringify(
                        {
                          requestId: retrievalResult.requestId,
                          url: retrievalResult.url,
                          selectedLayer: retrievalResult.selectedLayer,
                          cacheStatus: retrievalResult.cacheStatus,
                          resultStatus: retrievalResult.resultStatus,
                          qualityScore: retrievalResult.qualityScore,
                          latencyMs: retrievalResult.latencyMs,
                          structuredJson: retrievalResult.structuredJson ?? null,
                        },
                        null,
                        2
                      )}
                    </pre>
                  )}

                  {responseTab === 'trace' && Array.isArray(retrievalResult.steps) && (
                    <div className="divide-y divide-border rounded-none border border-border bg-secondary/40">
                      {retrievalResult.steps.map((s: any, idx: number) => (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 font-mono text-xs"
                        >
                          <span className="font-medium text-foreground">{s.stage}</span>
                          <span className="text-muted-foreground">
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
                      className="min-h-[44px] cursor-pointer"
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
    </div>
  );
}
