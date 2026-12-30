import { useEffect, useRef, useState } from 'react';
import { cn } from '@/src/lib/utils';

const DATASET_RECORDS = [
  { fact: 'Team plan costs $59', source: 'example.com/pricing', quality: 'High', license: 'Public' },
  { fact: '120 requests a minute', source: 'docs.example.com', quality: 'High', license: 'CC BY' },
  { fact: 'Refunds take five days', source: 'Support handbook', quality: 'High', license: 'Internal' },
] as const;

const STALE_CELL_INDEXES = [9, 10, 22, 23, 24, 37, 51];
const LOCAL_MODELS = ['Ollama', 'vLLM', 'LM Studio', 'Your own server'] as const;

function GovernedDatasetsDemo() {
  const [approved, setApproved] = useState([true, false, false]);
  const approvedCount = approved.filter(Boolean).length;

  return (
    <div className="bg-[#f4ebfd] p-3 md:p-5">
      <ul className="m-0 grid list-none gap-1 p-0">
        {DATASET_RECORDS.map((row, idx) => (
          <li
            key={row.fact}
            className="flex items-center justify-between gap-3 bg-white py-2 pr-2 pl-4"
          >
            <div className="min-w-0">
              <p className="m-0 leading-snug font-semibold text-[#0e0d14]">{row.fact}</p>
              <p className="mt-0.5 mb-0 text-sm leading-snug text-[#4d4a57]">
                {row.source}. {row.quality} quality. {row.license} license.
              </p>
            </div>
            <button
              type="button"
              aria-pressed={approved[idx]}
              aria-label={`${approved[idx] ? 'Approved' : 'Approve'}: ${row.fact}`}
              onClick={() => setApproved((prev) => prev.map((v, i) => (i === idx ? !v : v)))}
              className={cn(
                'h-11 w-[104px] flex-none cursor-pointer text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
                approved[idx]
                  ? 'bg-[#c2ee3a] text-[#0e0d14]'
                  : 'bg-[#0e0d14] text-white hover:bg-[#4b04d3]'
              )}
            >
              {approved[idx] ? 'Approved' : 'Approve'}
            </button>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="mt-4 mb-0 font-semibold tabular-nums text-[#0e0d14]">
        {approvedCount} of 3 records can train your model
      </p>
    </div>
  );
}

function FreshnessDemo() {
  const [staleMode, setStaleMode] = useState(false);

  return (
    <div className="bg-[#f4ebfd] p-5">
      <div aria-hidden="true" className="grid grid-cols-12 gap-1">
        {Array.from({ length: 60 }, (_, idx) => {
          const order = STALE_CELL_INDEXES.indexOf(idx);
          const isStale = staleMode && order >= 0;
          return (
            <span
              key={idx}
              style={{ transitionDelay: isStale ? `${order * 70}ms` : '0ms' }}
              className={cn(
                'aspect-square transition-[background-color,transform] duration-300',
                isStale ? 'scale-[0.55] bg-[#0e0d14]' : 'bg-[#c2ee3a]'
              )}
            />
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="m-0 font-semibold tabular-nums text-[#0e0d14]">
          {staleMode ? '7 of 60 records went stale' : 'All 60 records are fresh'}
        </p>
        <button
          type="button"
          onClick={() => setStaleMode((prev) => !prev)}
          className="inline-flex h-11 cursor-pointer items-center justify-center border border-[#0e0d14] bg-[#0e0d14] px-5 py-2 text-sm font-semibold text-white transition-colors duration-[180ms] hover:border-[#4b04d3] hover:bg-[#4b04d3] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0e0d14]"
        >
          {staleMode ? 'Refresh them' : 'Change the world'}
        </button>
      </div>
    </div>
  );
}

function DistillDemo() {
  const [teacher, setTeacher] = useState<'frontier' | 'open'>('frontier');

  return (
    <div>
      <div role="group" aria-label="Teacher" className="flex flex-wrap gap-1">
        {[
          { value: 'frontier' as const, label: 'Frontier model' },
          { value: 'open' as const, label: 'Open-weight model' },
        ].map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={teacher === opt.value}
            onClick={() => setTeacher(opt.value)}
            className={cn(
              'min-h-11 cursor-pointer px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
              teacher === opt.value
                ? 'bg-[#0e0d14] text-white'
                : 'bg-[#f4ebfd] text-[#0e0d14] hover:bg-[#dec8f8]'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="mt-1 flex h-[232px] items-end justify-between gap-3 overflow-hidden bg-[#f4ebfd] p-5">
        <div
          key={teacher}
          className={cn(
            'oz-swap-in flex h-full flex-1 items-end p-4 font-semibold text-white',
            teacher === 'frontier' ? 'bg-[#0e0d14]' : 'bg-[#4b04d3]'
          )}
        >
          The teacher
        </div>
        <p className="m-0 w-[84px] self-center text-center text-sm text-[#0e0d14]">
          teaches with your approved data
        </p>
        <div className="flex size-[108px] flex-none items-end bg-[#c2ee3a] p-3 leading-tight font-semibold text-[#0e0d14]">
          A small model you own
        </div>
      </div>
    </div>
  );
}

function PlugModelDemo() {
  const [scanState, setScanState] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [connected, setConnected] = useState<string[]>([]);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleScan = () => {
    setScanState('scanning');
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setScanState('done');
    }, 900);
  };

  const toggleModel = (name: string) => {
    setConnected((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  return (
    <div className="bg-[#f4ebfd] p-3 md:p-5">
      <ul className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2">
        {LOCAL_MODELS.map((name) => {
          const isConnected = connected.includes(name);
          return (
            <li key={name}>
              <button
                type="button"
                disabled={scanState !== 'done'}
                aria-pressed={isConnected}
                onClick={() => toggleModel(name)}
                className={cn(
                  'flex h-[76px] w-full items-center justify-between gap-3 px-4 text-left transition-colors duration-300 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4b04d3] enabled:cursor-pointer enabled:hover:bg-[#dec8f8]',
                  isConnected ? 'bg-[#c2ee3a]' : 'bg-white'
                )}
              >
                <span className="text-lg font-semibold text-[#0e0d14]">{name}</span>
                <span className="text-sm text-[#4d4a57]">
                  {isConnected ? 'Connected' : scanState === 'done' ? 'Found. Connect' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={handleScan}
        className="mt-3 inline-flex h-11 min-w-[190px] cursor-pointer items-center justify-center border border-[#0e0d14] bg-[#0e0d14] px-5 py-2 text-sm font-semibold text-white transition-colors duration-[180ms] hover:border-[#4b04d3] hover:bg-[#4b04d3] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0e0d14]"
      >
        {scanState === 'scanning'
          ? 'Scanning'
          : scanState === 'done'
            ? 'Scan again'
            : 'Scan for models'}
      </button>
    </div>
  );
}

const BENTO_SPANS = [
  'lg:col-span-7',
  'lg:col-span-5',
  'lg:col-span-5',
  'lg:col-span-7',
] as const;

export function TrainingBento() {
  const cards = [
    {
      title: 'Governed datasets',
      text: 'Every record is sourced, quality-scored, license-tagged, and human-approved before it trains anything.',
      demo: <GovernedDatasetsDemo />,
    },
    {
      title: 'Freshness you can measure',
      text: 'When the world changes, your dataset knows which records went stale.',
      demo: <FreshnessDemo />,
    },
    {
      title: 'Distill from any teacher',
      text: 'Use a frontier model or an open-weight one to teach a small model you own outright.',
      demo: <DistillDemo />,
    },
    {
      title: 'Plug in any model',
      text: 'Ollama, vLLM, LM Studio, or your own server. Scan, click, connected.',
      demo: <PlugModelDemo />,
    },
  ];

  return (
    <section
      id="training"
      className="w-full bg-[#c2ee3a] py-[72px] text-[#0e0d14] md:py-[128px]"
    >
      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px]">
        <h2 className="max-w-[1000px] text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] md:text-[3.25rem] lg:text-[4rem]">
          Train models on data you can actually defend.
        </h2>

        <div className="mt-12 grid gap-3 md:mt-16 lg:grid-cols-12">
          {cards.map((card, idx) => (
            <div key={card.title} className={cn('min-w-0', BENTO_SPANS[idx])}>
              <div className="flex h-full flex-col bg-white p-5 text-[#0e0d14] md:p-8">
                <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] md:text-[2rem]">
                  {card.title}
                </h3>
                <p className="mt-3 max-w-[520px] text-base leading-[1.5938rem] text-[#4d4a57]">
                  {card.text}
                </p>
                <div className="mt-8 flex flex-1 flex-col justify-end">{card.demo}</div>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-12 max-w-[1100px] text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-[#0e0d14] md:mt-16 md:text-[2rem]">
          Scraped data trains models that hallucinate. Verified data trains models you can ship.
        </p>
      </div>
    </section>
  );
}
