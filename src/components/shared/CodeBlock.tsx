import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';

export type CodeLang = 'curl' | 'ts' | 'python';
export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface CodeTab {
  id: string;
  label: string;
  method?: HttpMethod;
  endpoint?: string;
  filename?: string;
  code: string;
  isPreferredLang?: CodeLang;
}

export function getMethodBadgeClasses(method: HttpMethod, dark = false): string {
  if (dark) {
    switch (method) {
      case 'GET':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
      case 'POST':
        return 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30';
      case 'PATCH':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
      case 'DELETE':
        return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    }
  }
  switch (method) {
    case 'GET':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'POST':
      return 'bg-indigo-50 text-[#4F46E5] border-indigo-200';
    case 'PATCH':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'DELETE':
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
}

/**
 * Pure-JSX syntax highlighter (no dangerouslySetInnerHTML).
 * Muted palette: slate comments, sky keys, emerald strings, indigo keywords, amber numbers.
 */
function renderHighlightedLine(line: string, lineIndex: number): ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return (
      <span key={lineIndex} className="text-slate-400">
        {line}
      </span>
    );
  }

  const tokens: ReactNode[] = [];
  const pattern =
    /("(?:\\.|[^"\\])*"\s*:)|("(?:\\.|[^"\\])*")|('(?:\\.|[^'\\])*')|\b(import|from|export|const|let|await|async|new|return|def|curl|true|false|null|True|False|None|try|except|catch|throw|if|for|in|instanceof|print)\b|(\s-[A-Za-z-]+\b)|(\b\d+(?:\.\d+)?\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }

    const full = match[0];
    if (match[1]) {
      const colonPos = full.lastIndexOf(':');
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-sky-300">
          {full.slice(0, colonPos)}
        </span>,
        full.slice(colonPos)
      );
    } else if (match[2] || match[3]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-emerald-300">
          {full}
        </span>
      );
    } else if (match[4]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-indigo-300">
          {full}
        </span>
      );
    } else if (match[5]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-slate-300">
          {full}
        </span>
      );
    } else if (match[6]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-amber-200">
          {full}
        </span>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }

  return tokens.length > 0 ? tokens : line;
}

export interface CodeBlockProps {
  tabs?: CodeTab[];
  code?: string;
  label?: string;
  method?: HttpMethod;
  endpoint?: string;
  filename?: string;
  preferredLang?: CodeLang;
  onSelectLang?: (lang: CodeLang) => void;
  className?: string;
}

export function CodeBlock({
  tabs,
  code,
  label,
  method,
  endpoint,
  filename,
  preferredLang,
  onSelectLang,
  className = '',
}: CodeBlockProps) {
  const [localTabId, setLocalTabId] = useState<string>(tabs?.[0]?.id ?? '');
  const [copied, setCopied] = useState(false);

  const activeTab = useMemo(() => {
    if (!tabs || tabs.length === 0) return null;
    if (preferredLang) {
      const matchedPreferred = tabs.find((t) => t.isPreferredLang === preferredLang);
      if (matchedPreferred) return matchedPreferred;
    }
    return tabs.find((t) => t.id === localTabId) ?? tabs[0];
  }, [tabs, preferredLang, localTabId]);

  const activeCode = activeTab ? activeTab.code : (code ?? '');
  const activeLabel = activeTab ? activeTab.label : (label ?? 'Code');
  const activeMethod = activeTab ? activeTab.method : method;
  const activeEndpoint = activeTab ? activeTab.endpoint : endpoint;
  const activeFilename = activeTab ? activeTab.filename : filename;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(activeCode);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = activeCode;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const lines = activeCode.split('\n');

  return (
    <div className={`min-w-0 space-y-2.5 ${className}`}>
      {tabs && tabs.length > 1 && (
        <div
          role="tablist"
          aria-label="Code language"
          className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-[#E5E7EB] bg-slate-100/80 p-1"
        >
          {tabs.map((tab) => {
            const isSelected = activeTab?.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setLocalTabId(tab.id);
                  if (tab.isPreferredLang && onSelectLang) {
                    onSelectLang(tab.isPreferredLang);
                  }
                }}
                className={`min-h-[30px] rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-1 ${
                  isSelected
                    ? 'border border-[#E5E7EB] bg-white text-[#101116] font-semibold shadow-2xs'
                    : 'border border-transparent text-[#56585D] hover:text-[#101116]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0D1117]">
        {/* Header sits outside the horizontal scroll container so Copy stays pinned visible on mobile */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#10151E] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {activeMethod && (
              <span
                className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${getMethodBadgeClasses(activeMethod, true)}`}
              >
                {activeMethod}
              </span>
            )}
            <span className="truncate font-mono text-xs text-slate-300">
              {activeEndpoint ?? activeFilename ?? activeLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Code copied' : 'Copy code'}
            className="shrink-0 inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors duration-200 hover:bg-white/12 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5 text-slate-400" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-[1.68] text-slate-200">
          <code>
            {lines.map((line, i) => (
              <span key={i} className="block whitespace-pre">
                {renderHighlightedLine(line, i)}
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}

export interface ExampleResponseProps {
  json: string;
  label?: string;
  defaultOpen?: boolean;
}

export function ExampleResponse({
  json,
  label = 'Example response',
  defaultOpen = false,
}: ExampleResponseProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full min-h-[42px] items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-slate-50 px-3.5 py-2 text-left text-xs font-medium text-[#56585D] transition-colors duration-200 hover:bg-slate-100 hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
      >
        <span className="inline-flex items-center gap-2">
          {open ? (
            <ChevronDown className="size-3.5 text-[#56585D]" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 text-[#56585D]" aria-hidden="true" />
          )}
          <span>{label}</span>
        </span>
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#4F46E5]">
          200 OK · JSON
        </span>
      </button>

      {open && (
        <CodeBlock
          label="JSON"
          filename="200 OK · response.json"
          code={json}
        />
      )}
    </div>
  );
}
