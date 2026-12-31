/**
 * OriginZero Model Studio — Phase 11 "Connect as Agent" Panel.
 *
 * Displays the MCP endpoint URL, masked API key input with reveal toggle,
 * copy-paste config snippets for Ollama, LM Studio, llama.cpp, and any MCP
 * client, plus a live "Test agent connection" button that calls
 * `get_platform_status` via POST /mcp.
 */
import { useState } from 'react';
import { Check, Copy, Eye, EyeOff, Plug, Terminal } from 'lucide-react';
import { cn } from '@/src/lib/utils';

type SnippetId = 'ollama' | 'lmstudio' | 'llamacpp' | 'generic';

export function ConnectAsAgentPanel() {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://<your-originzero-host>';
  const mcpUrl = `${origin}/mcp`;

  const [apiKey, setApiKey] = useState('');
  const [revealKey, setRevealKey] = useState(false);
  const [activeTab, setActiveTab] = useState<SnippetId>('generic');
  const [copied, setCopied] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    payload?: string;
  } | null>(null);

  const displayKey = apiKey.trim() || 'oz_live_YOUR_API_KEY';

  const snippets: Record<SnippetId, { label: string; code: string }> = {
    generic: {
      label: 'Any MCP Client',
      code: JSON.stringify(
        {
          mcpServers: {
            originzero: {
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${displayKey}`,
              },
            },
          },
        },
        null,
        2
      ),
    },
    ollama: {
      label: 'Ollama Tool-Calling',
      code: [
        '# Configure your MCP-aware Ollama client (e.g. Open WebUI / mcphost / custom loop)',
        `export ORIGINZERO_MCP_URL="${mcpUrl}"`,
        `export ORIGINZERO_API_KEY="${displayKey}"`,
        'ollama pull llama3.2:latest',
        '# Point your agent host at $ORIGINZERO_MCP_URL with header:',
        '#   Authorization: Bearer $ORIGINZERO_API_KEY',
      ].join('\n'),
    },
    lmstudio: {
      label: 'LM Studio',
      code: JSON.stringify(
        {
          mcpServers: {
            originzero: {
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${displayKey}`,
              },
            },
          },
          note: 'Paste into LM Studio -> Program -> Install -> Edit mcp.json',
        },
        null,
        2
      ),
    },
    llamacpp: {
      label: 'llama.cpp Server',
      code: [
        '# Start llama-server locally with OpenAI-compatible tool calling',
        './llama-server -m ./models/model.gguf --port 8080 --jinja',
        '',
        '# Connect your MCP bridge to OriginZero:',
        `curl -sS -X POST "${mcpUrl}" \\`,
        `  -H "Authorization: Bearer ${displayKey}" \\`,
        '  -H "Content-Type: application/json" \\',
        '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_platform_status","arguments":{}}}\'',
      ].join('\n'),
    },
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[activeTab].code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleTestConnection = async () => {
    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      setTestResult({
        ok: false,
        message: 'Paste an OriginZero API key (oz_...) above to test the MCP agent connection.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${trimmedKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'get_platform_status',
            arguments: {},
          },
        }),
      });
      const raw = await res.text();
      if (!res.ok) {
        setTestResult({
          ok: false,
          message: `MCP returned HTTP ${res.status}. Verify the API key and ORIGINZERO_MCP_EXTENDED_TOOLS=true.`,
          payload: raw.slice(0, 400),
        });
        return;
      }
      let rpcError: string | null = null;
      try {
        const parsed = JSON.parse(raw) as {
          error?: { message?: string };
          result?: { isError?: boolean; content?: Array<{ text?: string }> };
        };
        if (parsed.error?.message) {
          rpcError = parsed.error.message;
        } else if (parsed.result?.isError) {
          rpcError = parsed.result.content?.[0]?.text || 'MCP tool returned an error.';
        }
      } catch {
        // SSE or non-JSON response; leave rpcError null if HTTP 200
      }
      if (rpcError) {
        setTestResult({
          ok: false,
          message: rpcError,
          payload: raw.slice(0, 400),
        });
        return;
      }
      setTestResult({
        ok: true,
        message: 'Agent connection verified via get_platform_status.',
        payload: raw.slice(0, 800),
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach /mcp endpoint.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="rounded-none border border-oz-ink bg-oz-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-oz-ink bg-oz-ink px-4 py-3 text-oz-white">
        <div className="flex items-center gap-2">
          <Plug className="size-4 text-oz-lime" />
          <h2 className="text-sm font-semibold text-oz-white">Connect as Agent (MCP)</h2>
        </div>
        <span className="font-mono text-[11px] text-oz-inverse-muted">POST {mcpUrl}</span>
      </div>

      <div className="space-y-4 p-4 text-xs">
        <p className="text-muted-foreground">
          Point any local model or MCP-capable client at your OriginZero workspace so it can discover capabilities, query governed spaces, watch fact deltas, and run evaluations.
        </p>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="relative">
            <label htmlFor="agent-mcp-key" className="mb-1 block text-[11px] font-medium text-foreground">
              Workspace API Key (masked)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="agent-mcp-key"
                type={revealKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste oz_live_... key for snippet & live test"
                className="w-full rounded-none border border-border bg-background px-3 py-1.5 font-mono text-xs text-foreground"
              />
              <button
                type="button"
                aria-label={revealKey ? 'Hide API key' : 'Reveal API key'}
                onClick={() => setRevealKey((v) => !v)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-none border border-border bg-background text-muted-foreground hover:text-foreground"
              >
                {revealKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </div>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testing}
              className="inline-flex h-8 items-center gap-1.5 rounded-none border border-border bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Terminal className="size-3.5" />
              {testing ? 'Testing...' : 'Test agent connection'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-border">
          {(['generic', 'ollama', 'lmstudio', 'llamacpp'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={cn(
                'border-b-2 px-3 py-1.5 text-[11px] font-medium transition-colors',
                activeTab === id
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {snippets[id].label}
            </button>
          ))}
        </div>

        <div className="relative">
          <pre className="overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-3.5 font-mono text-[11px] text-oz-white">
            {snippets[activeTab].code}
          </pre>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="absolute right-2 top-2 inline-flex cursor-pointer items-center gap-1 rounded-none border border-oz-white/25 bg-oz-white/10 px-2 py-1 text-[10px] font-semibold text-oz-white hover:bg-oz-lime hover:text-oz-ink hover:border-oz-lime"
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        {testResult && (
          <div
            className={cn(
              'rounded-none border p-3 text-xs',
              testResult.ok
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-red-300 bg-red-50 text-red-900'
            )}
          >
            <div className="font-semibold">{testResult.message}</div>
            {testResult.payload && (
              <pre className="mt-2 max-h-40 overflow-auto rounded-none border border-current/15 bg-oz-white/70 p-2 font-mono text-[10px] text-oz-ink">
                {testResult.payload}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
