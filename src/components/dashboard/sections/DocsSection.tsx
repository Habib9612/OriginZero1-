import {useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {cn} from '@/src/lib/utils';

export function DocsSection() {
  const [lang, setLang] = useState<'curl' | 'typescript' | 'python'>('curl');
  const [copied, setCopied] = useState(false);

  const baseUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';

  const snippets: Record<'curl' | 'typescript' | 'python', string> = {
    curl: `curl -X POST "${baseUrl}/api/retrieve" \\
  -H "Authorization: Bearer oz_live_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/article",
    "policy": "balanced",
    "bypassCache": false,
    "allowBrowser": true
  }'`,
    typescript: `const res = await fetch("${baseUrl}/api/retrieve", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.ORIGINZERO_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://example.com/article",
    policy: "balanced",
    bypassCache: false,
    allowBrowser: true,
  }),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(\`\${err.code}: \${err.error}\`);
}

const data = await res.json();
console.log(data.selectedLayer, data.qualityScore, data.markdown);`,
    python: `import os
import requests

resp = requests.post(
    "${baseUrl}/api/retrieve",
    headers={
        "Authorization": f"Bearer {os.environ['ORIGINZERO_API_KEY']}",
        "Content-Type": "application/json",
    },
    json={
        "url": "https://example.com/article",
        "policy": "balanced",
        "bypassCache": False,
        "allowBrowser": True,
    },
    timeout=30,
)
resp.raise_for_status()
payload = resp.json()
print(payload["selectedLayer"], payload["qualityScore"], payload["markdown"])`,
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[lang]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
          API Documentation
        </h2>
        <p className="mt-0.5 text-xs text-[#6B7280]">
          Authoritative REST reference for OriginZero authentication, retrieval contracts, routing policies, error codes, and rate limits.
        </p>
      </div>

      {/* Quickstart */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-[#111111]">
              POST /api/retrieve
            </h3>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              Executes GHOST → LITE → EDGE → LIVE retrieval and returns clean Markdown, structured JSON, and full stage decision trace.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {(['curl', 'typescript', 'python'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLang(tab)}
                className={cn(
                  'rounded-lg px-3 py-1 font-mono text-xs font-medium cursor-pointer',
                  lang === tab ? 'bg-[#111111] text-[#FFFFFF]' : 'text-[#6B7280] hover:text-[#111111]'
                )}
              >
                {tab}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="ml-2 inline-flex items-center gap-1 rounded-full border border-[#EAEAEA] px-3 py-1 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <pre className="overflow-x-auto rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs leading-relaxed text-[#111111]">
          {snippets[lang]}
        </pre>
      </div>

      {/* Authentication & Key Management */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#111111]">Authentication</h3>
          <p className="text-xs leading-relaxed text-[#6B7280]">
            Pass a workspace API key (`oz_live_...` for production or `oz_test_...` for development) using either header:
          </p>
          <pre className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3 font-mono text-xs text-[#111111]">
            {`Authorization: Bearer oz_live_...\n# or\nX-API-Key: oz_live_...`}
          </pre>
          <p className="text-xs leading-relaxed text-[#6B7280]">
            Keys can be scoped to specific Projects, renamed, rotated (`POST /api/keys/:keyId/rotate`), and immediately revoked (`POST /api/keys/revoke`).
          </p>
        </div>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#111111]">
            Rate Limits &amp; Response Headers
          </h3>
          <p className="text-xs leading-relaxed text-[#6B7280]">
            Every response from `/api/retrieve` exposes per-tenant sliding-window rate headers and retrieval metadata:
          </p>
          <ul className="space-y-1.5 font-mono text-xs text-[#111111]">
            <li>`X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset`</li>
            <li>`X-OriginZero-Request-Id` — Unique persisted audit identifier</li>
            <li>`X-OriginZero-Trace-Id` — OpenTelemetry distributed trace ID</li>
            <li>`X-OriginZero-Layer` — Selected layer (`ghost_cache`, `lite_http`, `live_browser`, etc.)</li>
            <li>`X-OriginZero-Cache` — `HIT`, `REVALIDATED_304`, `MISS`, or `BYPASS`</li>
          </ul>
        </div>
      </div>

      {/* Parameters & Error Codes */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-4">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Request Parameters</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Field</th>
                <th className="pb-2.5 pr-4 font-medium">Type</th>
                <th className="pb-2.5 pr-4 font-medium">Default</th>
                <th className="pb-2.5 font-medium">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              <tr>
                <td className="py-2.5 pr-4 font-semibold">url</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">string (required)</td>
                <td className="py-2.5 pr-4">—</td>
                <td className="py-2.5 text-[#6B7280]">Public http:// or https:// target URL (SSRF-validated).</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-semibold">policy</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">enum</td>
                <td className="py-2.5 pr-4">balanced</td>
                <td className="py-2.5 text-[#6B7280]">`balanced`, `lowest_cost`, `lowest_latency`, or `max_freshness`.</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-semibold">bypassCache</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">boolean</td>
                <td className="py-2.5 pr-4">false</td>
                <td className="py-2.5 text-[#6B7280]">Skips GHOST cache lookup and forces fresh origin retrieval.</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-semibold">allowBrowser</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">boolean</td>
                <td className="py-2.5 pr-4">true</td>
                <td className="py-2.5 text-[#6B7280]">Allows EDGE to escalate sparse/SPA pages to isolated Chromium LIVE.</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-semibold">maxAgeSeconds</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">integer (0..86400)</td>
                <td className="py-2.5 pr-4">300</td>
                <td className="py-2.5 text-[#6B7280]">Maximum acceptable cached age before conditional 304 revalidation.</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-semibold">projectId</td>
                <td className="py-2.5 pr-4 text-[#6B7280]">string (optional)</td>
                <td className="py-2.5 pr-4">key project</td>
                <td className="py-2.5 text-[#6B7280]">Attributes usage and trace logs to a specific workspace project.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-3">
        <h3 className="font-display text-sm font-semibold text-[#111111]">Structured Error Codes</h3>
        <div className="grid grid-cols-1 gap-2 font-mono text-xs sm:grid-cols-2">
          <div className="rounded-lg border border-[#EAEAEA] p-3">
            <span className="font-semibold">400 VALIDATION_ERROR / SSRF_BLOCKED</span>
            <p className="mt-1 text-[#6B7280]">Invalid payload or private/metadata IP range blocked.</p>
          </div>
          <div className="rounded-lg border border-[#EAEAEA] p-3">
            <span className="font-semibold">401 UNAUTHORIZED</span>
            <p className="mt-1 text-[#6B7280]">Missing, expired, or revoked API key or workspace session.</p>
          </div>
          <div className="rounded-lg border border-[#EAEAEA] p-3">
            <span className="font-semibold">402 QUOTA_EXCEEDED</span>
            <p className="mt-1 text-[#6B7280]">Monthly workspace request or retrieval credit allowance exhausted.</p>
          </div>
          <div className="rounded-lg border border-[#EAEAEA] p-3">
            <span className="font-semibold">429 RATE_LIMITED / 503 CIRCUIT_OPEN</span>
            <p className="mt-1 text-[#6B7280]">Tenant rate budget exceeded or target origin circuit breaker tripped.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
