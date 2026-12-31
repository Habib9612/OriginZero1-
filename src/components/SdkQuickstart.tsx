import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/src/lib/utils';

type SdkTab = 'typescript' | 'python' | 'curl';

interface CodeSnippet {
  id: SdkTab;
  label: string;
  filename: string;
  code: string;
}

const SNIPPETS: CodeSnippet[] = [
  {
    id: 'typescript',
    label: 'TypeScript',
    filename: 'agent-retrieval.ts',
    code: `import { OriginZeroClient } from '@originzero/sdk';

const client = new OriginZeroClient({
  apiKey: process.env.ORIGINZERO_API_KEY!,
});

// Intelligence Engine picks GHOST, LITE, EDGE, or LIVE automatically
const result = await client.retrieve({
  url: 'https://docs.stripe.com/api',
  policy: 'balanced',
  allowBrowser: true,
});

console.log(\`Tier: \${result.meta.tier} (\${result.meta.latencyMs}ms)\`);
console.log(result.markdown);`,
  },
  {
    id: 'python',
    label: 'Python',
    filename: 'agent_retriever.py',
    code: `import os
from originzero import OriginZeroClient

client = OriginZeroClient(api_key=os.environ["ORIGINZERO_API_KEY"])

response = client.retrieve(
    url="https://news.ycombinator.com/rss",
    policy="balanced",
    force_fresh=False,
)

print(f"Layer: {response.layer} | Latency: {response.latency_ms}ms")
print(response.markdown[:400])`,
  },
  {
    id: 'curl',
    label: 'cURL',
    filename: 'request.sh',
    code: `curl -X POST https://api.originzero.dev/api/retrieve \\
  -H "Authorization: Bearer <ORIGINZERO_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://linear.app/changelog",
    "policy": "balanced",
    "allowBrowser": true
  }'`,
  },
];

export function SdkQuickstart() {
  const [activeTab, setActiveTab] = useState<SdkTab>('typescript');
  const [copied, setCopied] = useState(false);

  const current = SNIPPETS.find((s) => s.id === activeTab) ?? SNIPPETS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div className="overflow-hidden rounded-none border border-[#1B2438] bg-[#060913] shadow-obsidian">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2438] bg-[#0B101E] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-slate-700" />
            <span className="size-2.5 rounded-full bg-slate-700" />
            <span className="size-2.5 rounded-full bg-slate-700" />
          </div>
          <span className="font-mono text-xs text-slate-400">{current.filename}</span>
        </div>

        <div
          role="tablist"
          aria-label="SDK language examples"
          className="flex items-center gap-1 rounded-none border border-[#1B2438] bg-[#060913] p-0.5"
        >
          {SNIPPETS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'rounded-none px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                activeTab === tab.id
                  ? 'bg-brand-accent text-white font-medium'
                  : 'text-slate-400 hover:text-slate-100'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          aria-live="polite"
          className="inline-flex items-center gap-1.5 rounded-none border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5 text-slate-400" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="overflow-x-auto bg-[#060913] p-5 font-mono text-xs leading-relaxed text-slate-100 sm:text-[13px]">
        <code>{current.code}</code>
      </pre>
    </div>
  );
}
