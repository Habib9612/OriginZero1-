import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  API_EXPLORER_ENDPOINTS,
  EXPLORER_GROUPS,
  findExplorerEndpoint,
  type ExplorerEndpoint,
  type ExplorerField,
  type ExplorerMethod,
  type ExplorerParam,
} from '@/src/data/apiExplorer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  apiExplorerRequest,
  apiRequest,
  stripApiKeyFromText,
  type ExplorerResponseMeta,
} from '@/src/lib/apiClient';
import { CodeBlock, type CodeLang, type CodeTab } from '@/src/components/shared/CodeBlock';
import { JsonViewer } from '@/src/components/api-explorer/JsonViewer';
import {
  buildResolvedPath,
  generateCurlCode,
  generatePythonCode,
  generateTypeScriptCode,
} from '@/src/components/api-explorer/codeGen';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Play,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';

interface WorkspaceKeySummary {
  keyId: string;
  label: string;
  keyPrefix: string;
  environment?: string;
  isRevoked?: boolean | number;
}

function getMethodBadgeStyle(method: ExplorerMethod, selected = false): string {
  if (selected) {
    switch (method) {
      case 'GET':
        return 'border-emerald-300/60 bg-emerald-500/15 text-emerald-700';
      case 'POST':
        return 'border-indigo-300/70 bg-indigo-500/15 text-[#4F46E5]';
      case 'DELETE':
        return 'border-rose-300/70 bg-rose-500/15 text-rose-700';
    }
  }
  switch (method) {
    case 'GET':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'POST':
      return 'border-indigo-200 bg-indigo-50 text-[#4F46E5]';
    case 'DELETE':
      return 'border-rose-200 bg-rose-50 text-rose-700';
  }
}

function getStatusBadgeStyle(status: number): {
  classes: string;
  label: string;
} {
  if (status >= 200 && status < 300) {
    return {
      classes: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
      label: `${status} OK`,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      classes: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
      label: status === 429 ? '429 RATE LIMITED' : `${status} CLIENT ERROR`,
    };
  }
  return {
    classes: 'border-rose-500/35 bg-rose-500/15 text-rose-300',
    label: status === 0 ? 'NETWORK ERROR' : `${status} SERVER ERROR`,
  };
}

function getInitialDefaults(endpoint: ExplorerEndpoint): {
  pathValues: Record<string, string>;
  queryValues: Record<string, string | boolean>;
  bodyValues: Record<string, string | boolean>;
} {
  const pathValues: Record<string, string> = {};
  const queryValues: Record<string, string | boolean> = {};
  const bodyValues: Record<string, string | boolean> = {};

  for (const p of endpoint.params) {
    if (p.in === 'path') {
      pathValues[p.name] = p.defaultValue !== undefined ? String(p.defaultValue) : '';
    } else if (p.type === 'boolean') {
      queryValues[p.name] = Boolean(p.defaultValue);
    } else {
      queryValues[p.name] = p.defaultValue !== undefined ? String(p.defaultValue) : '';
    }
  }

  for (const field of endpoint.bodySchema ?? []) {
    if (field.type === 'file') continue;
    if (field.type === 'boolean') {
      bodyValues[field.name] = Boolean(field.defaultValue);
    } else if (field.type === 'json') {
      bodyValues[field.name] =
        field.defaultValue !== undefined ? JSON.stringify(field.defaultValue, null, 2) : '';
    } else {
      bodyValues[field.name] =
        field.defaultValue !== undefined ? String(field.defaultValue) : '';
    }
  }

  return { pathValues, queryValues, bodyValues };
}

export interface ApiExplorerProps {
  initialEndpointId?: string;
  syncUrlQuery?: boolean;
}

export function ApiExplorer({
  initialEndpointId,
  syncUrlQuery = true,
}: ApiExplorerProps) {
  const { authenticated, navigate } = useCustomerAuth();

  const [selectedId, setSelectedId] = useState<string>(() => {
    if (initialEndpointId) return findExplorerEndpoint(initialEndpointId).id;
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('endpoint');
      if (param) return findExplorerEndpoint(param).id;
    }
    return findExplorerEndpoint(undefined).id;
  });

  const endpoint = useMemo(() => findExplorerEndpoint(selectedId), [selectedId]);

  const [pathValues, setPathValues] = useState<Record<string, string>>(
    () => getInitialDefaults(endpoint).pathValues
  );
  const [queryValues, setQueryValues] = useState<Record<string, string | boolean>>(
    () => getInitialDefaults(endpoint).queryValues
  );
  const [bodyValues, setBodyValues] = useState<Record<string, string | boolean>>(
    () => getInitialDefaults(endpoint).bodyValues
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Auth state: workspace key session or pasted API key
  const [authMode, setAuthMode] = useState<'workspace' | 'paste'>(() =>
    authenticated ? 'workspace' : 'paste'
  );
  const [workspaceKeys, setWorkspaceKeys] = useState<WorkspaceKeySummary[]>([]);
  const [workspaceKeysLoaded, setWorkspaceKeysLoaded] = useState(false);
  const [selectedKeyId, setSelectedKeyId] = useState<string>('');
  const [pastedApiKey, setPastedApiKey] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Feature flag detection (GIE)
  const [gieFlagStatus, setGieFlagStatus] = useState<{
    checked: boolean;
    enabled: boolean;
  }>({ checked: false, enabled: true });

  // Response & Code tabs
  const [rightTab, setRightTab] = useState<'response' | 'code'>('response');
  const [preferredLang, setPreferredLang] = useState<CodeLang>('curl');
  const [sending, setSending] = useState(false);
  const [liveResponse, setLiveResponse] = useState<ExplorerResponseMeta | null>(null);
  const [copiedResponse, setCopiedResponse] = useState(false);

  // Mobile selector sheet
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const selectorRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Sync URL query on browser back/forward navigation
  useEffect(() => {
    if (!syncUrlQuery || typeof window === 'undefined') return;
    const onPopState = () => {
      const next = new URLSearchParams(window.location.search).get('endpoint');
      if (next) {
        const resolved = findExplorerEndpoint(next);
        setSelectedId(resolved.id);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [syncUrlQuery]);

  // Reset form defaults when endpoint switches
  useEffect(() => {
    const defaults = getInitialDefaults(endpoint);
    setPathValues(defaults.pathValues);
    setQueryValues(defaults.queryValues);
    setBodyValues(defaults.bodyValues);
    setSelectedFile(null);
    setFieldErrors({});
    setLiveResponse(null);
    setAuthError(null);
  }, [endpoint]);

  // Adjust auth mode & load workspace keys when signed in
  useEffect(() => {
    if (!authenticated) {
      setAuthMode('paste');
      setWorkspaceKeys([]);
      setWorkspaceKeysLoaded(false);
      setSelectedKeyId('');
      return;
    }

    setAuthMode((prev) => (prev === 'paste' && pastedApiKey ? 'paste' : 'workspace'));
    let cancelled = false;
    apiRequest<{ keys?: WorkspaceKeySummary[] }>('/api/keys')
      .then((res) => {
        if (cancelled) return;
        const active = (res.keys ?? []).filter((k) => !k.isRevoked);
        setWorkspaceKeys(active);
        setWorkspaceKeysLoaded(true);
        setSelectedKeyId((prev) => {
          if (prev && active.some((k) => k.keyId === prev)) return prev;
          return active[0]?.keyId ?? '';
        });
      })
      .catch(() => {
        if (!cancelled) {
          setWorkspaceKeys([]);
          setWorkspaceKeysLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  // Check feature flag endpoint once when selecting a flag-gated endpoint
  useEffect(() => {
    if (!endpoint.requiresFlag || !endpoint.flagStatusEndpoint) return;
    let cancelled = false;
    const explicitKey = authMode === 'paste' ? pastedApiKey.trim() : '';
    apiExplorerRequest(endpoint.flagStatusEndpoint, {
      method: 'GET',
      ...(explicitKey
        ? { apiKey: explicitKey }
        : authenticated && authMode === 'workspace'
          ? { useSession: true }
          : {}),
    })
      .then((res) => {
        if (cancelled) return;
        const body = res.data as { enabled?: boolean } | null;
        if (res.status === 503 || (res.ok && body && body.enabled === false)) {
          setGieFlagStatus({ checked: true, enabled: false });
        } else if (res.ok && body && body.enabled === true) {
          setGieFlagStatus({ checked: true, enabled: true });
        } else {
          setGieFlagStatus({ checked: true, enabled: true });
        }
      })
      .catch(() => {
        if (!cancelled) setGieFlagStatus({ checked: true, enabled: true });
      });

    return () => {
      cancelled = true;
    };
  }, [endpoint.id, endpoint.requiresFlag, endpoint.flagStatusEndpoint, authenticated, authMode, pastedApiKey]);

  const handleSelectEndpoint = useCallback(
    (id: string) => {
      const resolved = findExplorerEndpoint(id);
      setSelectedId(resolved.id);
      setMobileSheetOpen(false);
      if (syncUrlQuery && typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('endpoint', resolved.id);
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    },
    [syncUrlQuery]
  );

  const handleDesktopListKeyDown = (e: React.KeyboardEvent, currentIndex: number) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const nextIdx =
      (currentIndex + delta + API_EXPLORER_ENDPOINTS.length) % API_EXPLORER_ENDPOINTS.length;
    const nextEp = API_EXPLORER_ENDPOINTS[nextIdx];
    handleSelectEndpoint(nextEp.id);
    selectorRefs.current[nextEp.id]?.focus();
  };

  useEffect(() => {
    if (!mobileSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileSheetOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileSheetOpen]);

  const selectedWorkspaceKey = useMemo(
    () => workspaceKeys.find((k) => k.keyId === selectedKeyId) ?? null,
    [workspaceKeys, selectedKeyId]
  );

  const flagDisabled = Boolean(
    endpoint.requiresFlag && gieFlagStatus.checked && !gieFlagStatus.enabled
  );

  // Typed parsed values for both request submission and live Code tab generation
  const parsedFormState = useMemo(() => {
    const queryOut: Record<string, unknown> = {};
    for (const p of endpoint.params.filter((item) => item.in === 'query')) {
      const raw = queryValues[p.name];
      if (p.type === 'boolean') {
        queryOut[p.name] = Boolean(raw);
      } else if (p.type === 'number') {
        const str = String(raw ?? '').trim();
        if (str !== '' && Number.isFinite(Number(str))) {
          queryOut[p.name] = Number(str);
        }
      } else {
        const str = String(raw ?? '').trim();
        if (str !== '') queryOut[p.name] = str;
      }
    }

    const bodyOut: Record<string, unknown> = {};
    for (const field of endpoint.bodySchema ?? []) {
      if (field.type === 'file') continue;
      const raw = bodyValues[field.name];
      if (field.type === 'boolean') {
        bodyOut[field.name] = Boolean(raw);
      } else if (field.type === 'number') {
        const str = String(raw ?? '').trim();
        if (str !== '' && Number.isFinite(Number(str))) {
          bodyOut[field.name] = Number(str);
        }
      } else if (field.type === 'json') {
        const str = String(raw ?? '').trim();
        if (str) {
          try {
            bodyOut[field.name] = JSON.parse(str);
          } catch {
            // Invalid JSON validated cleanly on submit
          }
        }
      } else {
        const str = String(raw ?? '').trim();
        if (str !== '') bodyOut[field.name] = str;
      }
    }

    return { queryOut, bodyOut };
  }, [endpoint, queryValues, bodyValues]);

  const codeTabs = useMemo<CodeTab[]>(() => {
    const baseUrl =
      typeof window !== 'undefined' ? window.location.origin : 'https://api.originzero.ai';
    const input = {
      endpoint,
      baseUrl,
      pathValues,
      queryValues: parsedFormState.queryOut,
      bodyValues: parsedFormState.bodyOut,
      selectedFileName: selectedFile?.name ?? null,
    };

    return [
      {
        id: `code-curl-${endpoint.id}`,
        label: 'cURL',
        isPreferredLang: 'curl',
        method: endpoint.method,
        endpoint: endpoint.path,
        code: generateCurlCode(input),
      },
      {
        id: `code-ts-${endpoint.id}`,
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: endpoint.method,
        endpoint: endpoint.sdkMethodTs ? `client.${endpoint.sdkMethodTs}()` : endpoint.path,
        code: generateTypeScriptCode(input),
      },
      {
        id: `code-py-${endpoint.id}`,
        label: 'Python',
        isPreferredLang: 'python',
        method: endpoint.method,
        endpoint: endpoint.sdkMethodPy ? `client.${endpoint.sdkMethodPy}()` : endpoint.path,
        code: generatePythonCode(input),
      },
    ];
  }, [endpoint, pathValues, parsedFormState, selectedFile]);

  const validateBeforeSend = (): {
    valid: boolean;
    bodyPayload: Record<string, unknown>;
  } => {
    const errors: Record<string, string> = {};
    const bodyPayload: Record<string, unknown> = {};

    // Auth validation
    if (!endpoint.unauthenticated) {
      if (authMode === 'paste') {
        if (!pastedApiKey.trim()) {
          setAuthError('Enter an API key or sign in to use a workspace key.');
        } else {
          setAuthError(null);
        }
      } else if (!authenticated || (!selectedWorkspaceKey && workspaceKeys.length === 0)) {
        setAuthError('No active workspace key found. Paste an API key or create one in Console.');
      } else {
        setAuthError(null);
      }
    } else {
      setAuthError(null);
    }

    // Path + Query params validation
    for (const p of endpoint.params) {
      const val = p.in === 'path' ? pathValues[p.name] : queryValues[p.name];
      if (p.required && (val === undefined || String(val).trim() === '')) {
        errors[`param:${p.name}`] = `${p.name} is required.`;
      } else if (p.type === 'number' && val !== undefined && String(val).trim() !== '') {
        if (!Number.isFinite(Number(val))) {
          errors[`param:${p.name}`] = `${p.name} must be a valid number.`;
        }
      }
    }

    // Body schema validation
    for (const field of endpoint.bodySchema ?? []) {
      if (field.type === 'file') {
        if (field.required && !selectedFile) {
          errors[`body:${field.name}`] = 'Select a file to upload.';
        }
        continue;
      }

      const raw = bodyValues[field.name];
      if (field.type === 'boolean') {
        bodyPayload[field.name] = Boolean(raw);
      } else if (field.type === 'number') {
        const str = String(raw ?? '').trim();
        if (field.required && !str) {
          errors[`body:${field.name}`] = `${field.name} is required.`;
        } else if (str) {
          const num = Number(str);
          if (!Number.isFinite(num)) {
            errors[`body:${field.name}`] = `${field.name} must be a valid number.`;
          } else {
            bodyPayload[field.name] = num;
          }
        }
      } else if (field.type === 'json') {
        const str = String(raw ?? '').trim();
        if (field.required && !str) {
          errors[`body:${field.name}`] = `${field.name} requires valid JSON.`;
        } else if (str) {
          try {
            bodyPayload[field.name] = JSON.parse(str);
          } catch {
            errors[`body:${field.name}`] = `${field.name} must be valid JSON.`;
          }
        }
      } else {
        const str = String(raw ?? '').trim();
        if (field.required && !str) {
          errors[`body:${field.name}`] = `${field.name} is required.`;
        } else if (str) {
          bodyPayload[field.name] = str;
        }
      }
    }

    const hasAuthProblem =
      !endpoint.unauthenticated &&
      ((authMode === 'paste' && !pastedApiKey.trim()) ||
        (authMode === 'workspace' && (!authenticated || workspaceKeys.length === 0)));

    setFieldErrors(errors);
    return {
      valid: Object.keys(errors).length === 0 && !hasAuthProblem,
      bodyPayload,
    };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || flagDisabled) return;

    const { valid, bodyPayload } = validateBeforeSend();
    if (!valid) return;

    setSending(true);
    setRightTab('response');

    try {
      const resolvedPath = buildResolvedPath(
        endpoint,
        pathValues,
        parsedFormState.queryOut
      );

      let formData: FormData | undefined;
      if (endpoint.isMultipart) {
        formData = new FormData();
        if (selectedFile) {
          formData.append('file', selectedFile);
        }
        if (bodyValues.sourceType) {
          formData.append('sourceType', String(bodyValues.sourceType));
        }
        if (bodyValues.projectId && String(bodyValues.projectId).trim()) {
          formData.append('projectId', String(bodyValues.projectId).trim());
        }
      }

      const explicitKey =
        !endpoint.unauthenticated && authMode === 'paste' ? pastedApiKey.trim() : '';

      const res = await apiExplorerRequest(resolvedPath, {
        method: endpoint.method,
        ...(endpoint.isMultipart
          ? { formData }
          : endpoint.method === 'POST'
            ? { body: bodyPayload }
            : {}),
        ...(explicitKey ? { apiKey: explicitKey } : {}),
        useSession: !endpoint.unauthenticated && authMode === 'workspace' && authenticated,
      });

      setLiveResponse(res);
    } finally {
      setSending(false);
    }
  };

  const handleCopyResponse = async () => {
    const payload = liveResponse ? liveResponse.data : endpoint.sampleResponse;
    const text = stripApiKeyFromText(JSON.stringify(payload, null, 2), pastedApiKey);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedResponse(true);
      window.setTimeout(() => setCopiedResponse(false), 1800);
    } catch {
      setCopiedResponse(false);
    }
  };

  const pathParams = endpoint.params.filter((p) => p.in === 'path');
  const queryParams = endpoint.params.filter((p) => p.in === 'query');
  const bodyFields = endpoint.bodySchema ?? [];

  const renderParamField = (p: ExplorerParam) => {
    const inputId = `explorer-param-${endpoint.id}-${p.name}`;
    const err = fieldErrors[`param:${p.name}`];
    const value = p.in === 'path' ? (pathValues[p.name] ?? '') : queryValues[p.name];

    const onUpdate = (next: string | boolean) => {
      if (p.in === 'path') {
        setPathValues((prev) => ({ ...prev, [p.name]: String(next) }));
      } else {
        setQueryValues((prev) => ({ ...prev, [p.name]: next }));
      }
      if (err) {
        setFieldErrors((prev) => {
          const copy = { ...prev };
          delete copy[`param:${p.name}`];
          return copy;
        });
      }
    };

    if (p.type === 'boolean') {
      return (
        <div key={p.name} className="flex items-start justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5">
          <div>
            <label htmlFor={inputId} className="block font-mono text-xs font-semibold text-[#101116] cursor-pointer">
              {p.name}
            </label>
            <p className="mt-0.5 text-xs text-[#56585D]">{p.description}</p>
          </div>
          <input
            id={inputId}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onUpdate(e.target.checked)}
            className="mt-0.5 size-4 rounded border-[#E5E7EB] accent-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
          />
        </div>
      );
    }

    return (
      <div key={p.name} className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="font-mono text-xs font-semibold text-[#101116]">
            {p.name}
            {p.required && <span className="ml-1 text-rose-600" aria-hidden="true">*</span>}
          </label>
          <span className="font-mono text-[11px] text-[#56585D]">{p.in} · {p.type}</span>
        </div>
        {p.type === 'enum' && p.options ? (
          <select
            id={inputId}
            value={String(value ?? '')}
            onChange={(e) => onUpdate(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs text-[#101116] focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
          >
            {p.options.map((opt) => (
              <option key={opt || '__empty'} value={opt}>
                {opt === '' ? '(any)' : opt}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={inputId}
            type={p.type === 'number' ? 'number' : 'text'}
            value={String(value ?? '')}
            onChange={(e) => onUpdate(e.target.value)}
            placeholder={p.example}
            aria-invalid={Boolean(err)}
            className="min-h-[40px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs text-[#101116] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
          />
        )}
        <p className="text-xs text-[#56585D]">{p.description}</p>
        {err && <p role="alert" className="text-xs font-medium text-rose-600">{err}</p>}
      </div>
    );
  };

  const renderBodyField = (field: ExplorerField) => {
    const inputId = `explorer-body-${endpoint.id}-${field.name}`;
    const err = fieldErrors[`body:${field.name}`];
    const value = bodyValues[field.name];

    const onUpdate = (next: string | boolean) => {
      setBodyValues((prev) => ({ ...prev, [field.name]: next }));
      if (err) {
        setFieldErrors((prev) => {
          const copy = { ...prev };
          delete copy[`body:${field.name}`];
          return copy;
        });
      }
    };

    if (field.type === 'file') {
      return (
        <div key={field.name} className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={inputId} className="font-mono text-xs font-semibold text-[#101116]">
              {field.name}
              {field.required && <span className="ml-1 text-rose-600" aria-hidden="true">*</span>}
            </label>
            <span className="font-mono text-[11px] text-[#56585D]">multipart file</span>
          </div>
          <label
            htmlFor={inputId}
            className="flex min-h-[48px] items-center justify-between gap-3 rounded-lg border border-dashed border-[#CBD5E1] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#56585D] hover:border-[#4F46E5] hover:bg-indigo-50/30 cursor-pointer transition-colors"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <Upload className="size-4 shrink-0 text-[#4F46E5]" aria-hidden="true" />
              <span className="truncate font-mono text-[#101116]">
                {selectedFile ? `${selectedFile.name} (${Math.max(1, Math.round(selectedFile.size / 1024))} KB)` : 'Choose file to upload...'}
              </span>
            </span>
            <span className="shrink-0 rounded-md border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#101116]">
              Browse
            </span>
          </label>
          <input
            id={inputId}
            type="file"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              setSelectedFile(file);
              if (err) {
                setFieldErrors((prev) => {
                  const copy = { ...prev };
                  delete copy[`body:${field.name}`];
                  return copy;
                });
              }
            }}
            className="sr-only"
          />
          <p className="text-xs text-[#56585D]">{field.description}</p>
          {err && <p role="alert" className="text-xs font-medium text-rose-600">{err}</p>}
        </div>
      );
    }

    if (field.type === 'boolean') {
      return (
        <div key={field.name} className="flex items-start justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5">
          <div>
            <label htmlFor={inputId} className="block font-mono text-xs font-semibold text-[#101116] cursor-pointer">
              {field.name}
            </label>
            <p className="mt-0.5 text-xs text-[#56585D]">{field.description}</p>
          </div>
          <input
            id={inputId}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onUpdate(e.target.checked)}
            className="mt-0.5 size-4 rounded border-[#E5E7EB] accent-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
          />
        </div>
      );
    }

    return (
      <div key={field.name} className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="font-mono text-xs font-semibold text-[#101116]">
            {field.name}
            {field.required && <span className="ml-1 text-rose-600" aria-hidden="true">*</span>}
          </label>
          <span className="font-mono text-[11px] text-[#56585D]">body · {field.type}</span>
        </div>

        {field.type === 'enum' && field.options ? (
          <select
            id={inputId}
            value={String(value ?? '')}
            onChange={(e) => onUpdate(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs text-[#101116] focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
          >
            {field.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : field.type === 'json' ? (
          <textarea
            id={inputId}
            rows={2}
            value={String(value ?? '')}
            onChange={(e) => onUpdate(e.target.value)}
            placeholder={field.example}
            aria-invalid={Boolean(err)}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs text-[#101116] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
          />
        ) : (
          <input
            id={inputId}
            type={field.type === 'number' ? 'number' : 'text'}
            value={String(value ?? '')}
            onChange={(e) => onUpdate(e.target.value)}
            placeholder={field.example}
            aria-invalid={Boolean(err)}
            className="min-h-[40px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-xs text-[#101116] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
          />
        )}

        <p className="text-xs text-[#56585D]">{field.description}</p>
        {err && <p role="alert" className="text-xs font-medium text-rose-600">{err}</p>}
      </div>
    );
  };

  const statusMeta = liveResponse ? getStatusBadgeStyle(liveResponse.status) : null;

  return (
    <div className="space-y-6 font-sans text-[#101116]">
      {/* Mobile Endpoint Picker Trigger (< lg) */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setMobileSheetOpen(true)}
          aria-expanded={mobileSheetOpen}
          className="flex w-full min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-2.5 text-left transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getMethodBadgeStyle(
                endpoint.method
              )}`}
            >
              {endpoint.method}
            </span>
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-semibold text-[#101116]">
                {endpoint.path}
              </div>
              <div className="truncate text-xs text-[#56585D]">{endpoint.title}</div>
            </div>
          </div>
          <ChevronDown className="size-4 shrink-0 text-[#56585D]" aria-hidden="true" />
        </button>
      </div>

      {/* Mobile Endpoint Picker Bottom Sheet */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Choose API endpoint"
        >
          <button
            type="button"
            aria-label="Close endpoint list"
            onClick={() => setMobileSheetOpen(false)}
            className="fixed inset-0 bg-[#101116]/35 backdrop-blur-[2px] cursor-pointer"
          />
          <div className="fixed inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-2xl border-t border-[#E5E7EB] bg-white px-5 pb-8 pt-3">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
              <span className="text-sm font-semibold text-[#101116]">
                Endpoints ({API_EXPLORER_ENDPOINTS.length})
              </span>
              <button
                type="button"
                aria-label="Close picker"
                onClick={() => setMobileSheetOpen(false)}
                className="inline-flex size-9 items-center justify-center rounded-lg text-[#56585D] hover:bg-slate-100 cursor-pointer"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 space-y-5">
              {EXPLORER_GROUPS.map((group) => {
                const items = API_EXPLORER_ENDPOINTS.filter((ep) => ep.group === group);
                return (
                  <div key={group} className="space-y-1.5">
                    <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#56585D]">
                      {group}
                    </div>
                    <div className="space-y-1">
                      {items.map((ep) => {
                        const isSelected = ep.id === endpoint.id;
                        return (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => handleSelectEndpoint(ep.id)}
                            className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-[#4F46E5] bg-indigo-50/70'
                                : 'border-transparent hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getMethodBadgeStyle(
                                ep.method,
                                isSelected
                              )}`}
                            >
                              {ep.method}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-xs font-semibold text-[#101116]">
                                {ep.path}
                              </div>
                              <div className="truncate text-xs text-[#56585D]">{ep.title}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Main Layout: Desktop Endpoint Rail + Request Form | Live Response & Generated Code */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Desktop Grouped Endpoint Selector */}
        <aside
          aria-label="API endpoints"
          className="hidden lg:block lg:col-span-3 rounded-2xl border border-[#E5E7EB] bg-white p-3.5 self-start lg:sticky lg:top-24 lg:max-h-[calc(100vh-7.5rem)] lg:overflow-y-auto"
        >
          <div className="space-y-5">
            {EXPLORER_GROUPS.map((group) => {
              const items = API_EXPLORER_ENDPOINTS.filter((ep) => ep.group === group);
              return (
                <div key={group}>
                  <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#56585D]">
                    {group}
                  </p>
                  <ul className="space-y-0.5" role="listbox" aria-label={group}>
                    {items.map((ep) => {
                      const isSelected = ep.id === endpoint.id;
                      const flatIndex = API_EXPLORER_ENDPOINTS.findIndex((x) => x.id === ep.id);
                      return (
                        <li key={ep.id}>
                          <button
                            ref={(el) => {
                              selectorRefs.current[ep.id] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelectEndpoint(ep.id)}
                            onKeyDown={(e) => handleDesktopListKeyDown(e, flatIndex)}
                            className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                              isSelected
                                ? 'border-[#4F46E5]/30 bg-indigo-50/70 text-[#101116]'
                                : 'border-transparent text-[#56585D] hover:bg-slate-50 hover:text-[#101116]'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getMethodBadgeStyle(
                                  ep.method,
                                  isSelected
                                )}`}
                              >
                                {ep.method}
                              </span>
                              <span className="truncate font-mono text-[11.5px] font-semibold text-[#101116]">
                                {ep.path}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-xs text-[#56585D]">{ep.title}</div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Left Interactive Request Builder */}
        <section className="min-w-0 lg:col-span-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 self-start">
          <div className="border-b border-[#E5E7EB] pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${getMethodBadgeStyle(
                    endpoint.method
                  )}`}
                >
                  {endpoint.method}
                </span>
                <code className="truncate font-mono text-xs font-semibold text-[#101116]">
                  {endpoint.path}
                </code>
              </div>
              {endpoint.docSectionId && (
                <button
                  type="button"
                  onClick={() => navigate(`/docs#${endpoint.docSectionId}`)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] whitespace-nowrap"
                >
                  <BookOpen className="size-3.5" aria-hidden="true" />
                  <span>Read guide</span>
                </button>
              )}
            </div>
            <h2 className="mt-2.5 text-lg font-semibold text-[#101116]">{endpoint.title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-[#56585D]">{endpoint.description}</p>
          </div>

          {/* GIE Flag Disabled Notice */}
          {flagDisabled && (
            <div
              role="status"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950"
            >
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <div className="font-semibold">
                  Global Intelligence ({endpoint.requiresFlag}) is disabled on this server
                </div>
                <p className="mt-1 text-amber-900/80 leading-relaxed">
                  Set <code className="font-mono font-semibold">ORIGINZERO_GIE_ENABLED=true</code> on
                  the server and restart to enable ontology and entity graph endpoints.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
            {/* Authentication Section */}
            <div className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101116]">
                  <KeyRound className="size-3.5 text-[#4F46E5]" aria-hidden="true" />
                  <span>Authentication</span>
                </span>
                {!endpoint.unauthenticated && !authenticated && (
                  <button
                    type="button"
                    onClick={() => navigate('/register')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <span>Get an API key</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </button>
                )}
              </div>

              {endpoint.unauthenticated ? (
                <p className="text-xs text-[#56585D]">
                  No API key required for this endpoint.
                </p>
              ) : (
                <>
                  {authenticated && (
                    <div
                      role="tablist"
                      aria-label="Authentication method"
                      className="inline-flex w-full rounded-lg border border-[#E5E7EB] bg-white p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authMode === 'workspace'}
                        onClick={() => {
                          setAuthMode('workspace');
                          setAuthError(null);
                        }}
                        className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          authMode === 'workspace'
                            ? 'bg-[#4F46E5] text-white'
                            : 'text-[#56585D] hover:text-[#101116]'
                        }`}
                      >
                        Use a key from this workspace
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authMode === 'paste'}
                        onClick={() => {
                          setAuthMode('paste');
                          setAuthError(null);
                        }}
                        className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          authMode === 'paste'
                            ? 'bg-[#4F46E5] text-white'
                            : 'text-[#56585D] hover:text-[#101116]'
                        }`}
                      >
                        Paste API key
                      </button>
                    </div>
                  )}

                  {authenticated && authMode === 'workspace' ? (
                    workspaceKeys.length > 0 ? (
                      <div className="space-y-2">
                        <label htmlFor="explorer-workspace-key" className="sr-only">
                          Workspace API key
                        </label>
                        <select
                          id="explorer-workspace-key"
                          value={selectedKeyId}
                          onChange={(e) => setSelectedKeyId(e.target.value)}
                          className="min-h-[38px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-xs text-[#101116] focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
                        >
                          {workspaceKeys.map((k) => (
                            <option key={k.keyId} value={k.keyId}>
                              {k.label} ({k.keyPrefix}••••••••)
                            </option>
                          ))}
                        </select>
                        {selectedWorkspaceKey && (
                          <p className="font-mono text-[11px] text-[#56585D]">
                            Active key masked: {selectedWorkspaceKey.keyPrefix}•••••••••••• (executed via signed workspace session)
                          </p>
                        )}
                      </div>
                    ) : workspaceKeysLoaded ? (
                      <div className="space-y-2 text-xs text-[#56585D]">
                        <p>No active API keys in this workspace yet.</p>
                        <button
                          type="button"
                          onClick={() => navigate('/console')}
                          className="font-semibold text-[#4F46E5] hover:underline cursor-pointer"
                        >
                          Create a key in Console
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-[#56585D]">Loading workspace keys...</p>
                    )
                  ) : (
                    <div className="space-y-1.5">
                      <label htmlFor="explorer-api-key" className="sr-only">
                        API Key
                      </label>
                      <input
                        id="explorer-api-key"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={pastedApiKey}
                        onChange={(e) => {
                          setPastedApiKey(e.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder="oz_live_••••••••••••••••"
                        className="min-h-[38px] w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-xs text-[#101116] placeholder:text-slate-400 focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
                      />
                      <p className="text-[11px] text-[#56585D]">
                        Sent directly in the <code className="font-mono">Authorization</code> header. Masked after entry and never logged.
                      </p>
                    </div>
                  )}

                  {authError && (
                    <p role="alert" className="text-xs font-medium text-rose-600">
                      {authError}
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Parameters & Body Fields */}
            {pathParams.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#56585D]">
                  Path Parameters
                </h3>
                {pathParams.map(renderParamField)}
              </div>
            )}

            {queryParams.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#56585D]">
                  Query Parameters
                </h3>
                {queryParams.map(renderParamField)}
              </div>
            )}

            {bodyFields.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#56585D]">
                  {endpoint.isMultipart ? 'Multipart Form Data' : 'Request Body'}
                </h3>
                {bodyFields.map(renderBodyField)}
              </div>
            )}

            <button
              type="submit"
              disabled={sending || flagDisabled}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2 whitespace-nowrap"
            >
              {sending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>Sending request...</span>
                </>
              ) : (
                <>
                  <Play className="size-4" aria-hidden="true" />
                  <span>Send Request</span>
                </>
              )}
            </button>
          </form>
        </section>

        {/* Right Pane: Live Response & Generated SDK Code */}
        <section
          aria-live="polite"
          className="min-w-0 lg:col-span-5 lg:sticky lg:top-24 lg:self-start space-y-3"
        >
          {/* Response / Code Tabs & Action Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Explorer output view"
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'response'}
                onClick={() => setRightTab('response')}
                className={`min-h-[32px] rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                  rightTab === 'response'
                    ? 'bg-[#101116] text-white'
                    : 'text-[#56585D] hover:text-[#101116]'
                }`}
              >
                Response
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'code'}
                onClick={() => setRightTab('code')}
                className={`min-h-[32px] rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                  rightTab === 'code'
                    ? 'bg-[#101116] text-white'
                    : 'text-[#56585D] hover:text-[#101116]'
                }`}
              >
                Code
              </button>
            </div>

            {rightTab === 'response' && (
              <button
                type="button"
                onClick={() => void handleCopyResponse()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#101116] hover:border-[#4F46E5] cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
              >
                {copiedResponse ? (
                  <>
                    <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
                    <span className="text-emerald-700">Copied JSON</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5 text-[#56585D]" aria-hidden="true" />
                    <span>Copy response</span>
                  </>
                )}
              </button>
            )}
          </div>

          {rightTab === 'response' ? (
            <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0D1117]">
              {/* Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#10151E] px-4 py-2.5">
                {liveResponse && statusMeta ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${statusMeta.classes}`}
                    >
                      {statusMeta.label}
                    </span>
                    <span className="font-mono text-xs text-slate-300 tabular-nums">
                      {liveResponse.latencyMs} ms
                    </span>
                    {liveResponse.rateLimit.remaining !== null &&
                      liveResponse.rateLimit.limit !== null && (
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {liveResponse.rateLimit.remaining}/{liveResponse.rateLimit.limit} remaining
                        </span>
                      )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-300">
                      Sample
                    </span>
                    <span className="text-xs text-slate-400">
                      Preview response before sending a live request
                    </span>
                  </div>
                )}
              </div>

              {/* 429 Rate Limit Guidance */}
              {liveResponse?.status === 429 && (
                <div className="flex items-start gap-2.5 border-b border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">Rate limit exceeded (HTTP 429)</div>
                    <p className="mt-0.5 text-amber-100/85">
                      {liveResponse.retryAfterSeconds !== null
                        ? `Wait ${liveResponse.retryAfterSeconds}s before retrying (from Retry-After header).`
                        : 'Wait for your tenant window to reset before retrying.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Explicit Error Summary Banner for 4xx/5xx/Network */}
              {liveResponse && !liveResponse.ok && liveResponse.status !== 429 && (
                <div className="flex items-start gap-2.5 border-b border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-300" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">
                      Request failed ({liveResponse.status === 0 ? 'Network error' : `HTTP ${liveResponse.status}`})
                    </div>
                    <p className="mt-0.5 text-rose-100/85">
                      {typeof (liveResponse.data as { error?: unknown })?.error === 'string'
                        ? stripApiKeyFromText(
                            String((liveResponse.data as { error?: unknown }).error),
                            pastedApiKey
                          )
                        : 'Inspect the JSON payload below for error details.'}
                    </p>
                  </div>
                </div>
              )}

              <JsonViewer
                data={liveResponse ? liveResponse.data : endpoint.sampleResponse}
                dimmed={!liveResponse}
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              <CodeBlock
                tabs={codeTabs}
                preferredLang={preferredLang}
                onSelectLang={setPreferredLang}
              />
              <p className="text-xs text-[#56585D]">
                Generated live from your current form inputs. Set{' '}
                <code className="font-mono text-[#101116]">ORIGINZERO_API_KEY</code> in your shell
                or environment before running.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
