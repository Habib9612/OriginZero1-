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
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/50 px-4 py-3">
        <span className="font-mono text-xs text-muted-foreground">{current.filename}</span>

        <div className="flex items-center gap-1 rounded-full border border-border bg-background p-0.5">
          {SNIPPETS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'rounded-full px-3 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                activeTab === tab.id
                  ? 'bg-primary text-primary-foreground font-medium'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-success" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5 text-muted-foreground" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="overflow-x-auto bg-background/50 p-5 font-mono text-xs leading-relaxed text-foreground sm:text-sm">
        <code>{current.code}</code>
      </pre>
    </div>
  );
}
