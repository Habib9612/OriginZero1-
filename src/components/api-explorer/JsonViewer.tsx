import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface JsonNodeProps {
  name?: string;
  value: unknown;
  depth: number;
  isLast: boolean;
}

function renderPrimitive(value: unknown): ReactNode {
  if (value === null) {
    return <span className="text-indigo-300">null</span>;
  }
  if (typeof value === 'boolean') {
    return <span className="text-indigo-300">{value ? 'true' : 'false'}</span>;
  }
  if (typeof value === 'number') {
    return <span className="text-amber-200 tabular-nums">{String(value)}</span>;
  }
  if (typeof value === 'string') {
    return <span className="text-emerald-300 break-all">{JSON.stringify(value)}</span>;
  }
  return <span className="text-slate-300">{String(value)}</span>;
}

function JsonNode({ name, value, depth, isLast }: JsonNodeProps) {
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object' && !isArray;
  const isExpandable = isArray || isObject;

  const [expanded, setExpanded] = useState<boolean>(depth < 2);
  const comma = isLast ? '' : ',';

  if (!isExpandable) {
    return (
      <div className="leading-[1.6] whitespace-pre-wrap">
        {name !== undefined && (
          <>
            <span className="text-sky-300">{JSON.stringify(name)}</span>
            <span className="text-slate-400">: </span>
          </>
        )}
        {renderPrimitive(value)}
        <span className="text-slate-500">{comma}</span>
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((v, idx) => [String(idx), v] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  if (entries.length === 0) {
    return (
      <div className="leading-[1.6]">
        {name !== undefined && (
          <>
            <span className="text-sky-300">{JSON.stringify(name)}</span>
            <span className="text-slate-400">: </span>
          </>
        )}
        <span className="text-slate-300">
          {openBracket}
          {closeBracket}
        </span>
        <span className="text-slate-500">{comma}</span>
      </div>
    );
  }

  return (
    <div className="leading-[1.6]">
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${name ?? 'node'}` : `Expand ${name ?? 'node'}`}
          className="-ml-4 inline-flex size-4 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-400"
        >
          {expanded ? (
            <ChevronDown className="size-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3" aria-hidden="true" />
          )}
        </button>

        {name !== undefined && (
          <>
            <span className="text-sky-300">{JSON.stringify(name)}</span>
            <span className="text-slate-400">: </span>
          </>
        )}

        <span className="text-slate-300">{openBracket}</span>

        {!expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="mx-1 rounded bg-white/8 px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-white/15 hover:text-slate-200 cursor-pointer"
          >
            {isArray
              ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'}`
              : `${entries.length} ${entries.length === 1 ? 'key' : 'keys'}`}
          </button>
        )}

        {!expanded && (
          <>
            <span className="text-slate-300">{closeBracket}</span>
            <span className="text-slate-500">{comma}</span>
          </>
        )}
      </div>

      {expanded && (
        <div className="border-l border-white/10 pl-5 ml-1">
          {entries.map(([k, v], idx) => (
            <JsonNode
              key={k}
              name={isArray ? undefined : k}
              value={v}
              depth={depth + 1}
              isLast={idx === entries.length - 1}
            />
          ))}
        </div>
      )}

      {expanded && (
        <div>
          <span className="text-slate-300">{closeBracket}</span>
          <span className="text-slate-500">{comma}</span>
        </div>
      )}
    </div>
  );
}

export function JsonViewer({
  data,
  dimmed = false,
}: {
  data: unknown;
  dimmed?: boolean;
}) {
  return (
    <div
      className={`overflow-x-auto p-4 pl-7 font-mono text-[12.5px] text-slate-200 transition-opacity ${
        dimmed ? 'opacity-75' : 'opacity-100'
      }`}
    >
      <JsonNode value={data} depth={0} isLast={true} />
    </div>
  );
}
