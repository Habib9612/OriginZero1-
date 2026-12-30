import { useState } from 'react';
import { cn } from '@/src/lib/utils';

type RetrieveTab = 'markdown' | 'data' | 'screenshot';
type WatchTab = 'layout' | 'price';
type ActionTab = 'click' | 'type' | 'scroll' | 'screenshot';

const RETRIEVE_CONTENT: Record<'markdown' | 'data', string> = {
  markdown: `# Team plan\n\n$59 per seat, billed monthly.\n\n- Shared workspaces\n- Audit log\n- Email support`,
  data: `{\n  "plan": "Team",\n  "price": 59,\n  "per": "seat",\n  "billed": "monthly",\n  "features": 3\n}`,
};

const INVOICES = [
  'March invoice',
  'April invoice',
  'May invoice',
  'June invoice',
  'July invoice',
];

function SegmentedButtons<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          onClick={() => onChange(opt.value)}
          className={cn(
            'min-h-11 cursor-pointer px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
            opt.value === value
              ? 'bg-[#0e0d14] text-white'
              : 'bg-[#f4ebfd] text-[#0e0d14] hover:bg-[#dec8f8]'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function RetrieveDemo() {
  const [tab, setTab] = useState<RetrieveTab>('markdown');
  return (
    <div>
      <SegmentedButtons
        label="Output format"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'markdown', label: 'Markdown' },
          { value: 'data', label: 'Structured data' },
          { value: 'screenshot', label: 'Screenshot' },
        ]}
      />
      <div className="mt-1 h-[232px] overflow-hidden bg-[#f4ebfd] p-5">
        <div key={tab} className="oz-swap-in h-full">
          {tab === 'screenshot' ? (
            <div className="mx-auto flex h-full max-w-[420px] flex-col bg-white p-5">
              <span className="text-2xl font-semibold">Team</span>
              <span className="text-sm text-[#4d4a57]">$59 per seat, billed monthly</span>
              <span className="mt-auto bg-[#0e0d14] py-2 text-center text-sm font-semibold text-white">
                Choose Team
              </span>
            </div>
          ) : (
            <pre className="m-0 whitespace-pre-wrap font-mono text-sm leading-6 text-[#0e0d14]">
              {RETRIEVE_CONTENT[tab]}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}

function WatchDemo() {
  const [tab, setTab] = useState<WatchTab>('price');
  const priceChanged = tab === 'price';

  return (
    <div>
      <SegmentedButtons
        label="Change the watched page"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'layout', label: 'Move the layout' },
          { value: 'price', label: 'Change the price' },
        ]}
      />
      <div aria-live="polite" className="mt-1 h-[232px] bg-[#f4ebfd] p-5">
        <div key={tab} className="oz-swap-in flex h-full flex-col">
          <div
            className={cn(
              'flex items-center justify-between bg-white p-4',
              !priceChanged && 'flex-row-reverse'
            )}
          >
            <span className="font-semibold">Team plan</span>
            <span className="text-xl font-semibold tabular-nums">
              {priceChanged ? (
                <>
                  <s className="mr-2 text-base font-normal text-[#4d4a57]">$49</s>$59
                </>
              ) : (
                '$49'
              )}
            </span>
          </div>
          <div
            className={cn(
              'mt-auto p-4',
              priceChanged ? 'bg-[#4b04d3] text-white' : 'bg-[#dec8f8] text-[#0e0d14]'
            )}
          >
            <p className="m-0 font-semibold">
              {priceChanged ? 'Your agent was notified' : 'No alert sent'}
            </p>
            <p className="mt-1 mb-0 text-sm">
              {priceChanged
                ? 'The Team plan went from $49 to $59.'
                : 'The page moved around. The facts are the same.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ActDemo() {
  const [tab, setTab] = useState<ActionTab>('click');
  const typed = tab !== 'click';
  const scrolled = tab === 'scroll' || tab === 'screenshot';

  return (
    <div>
      <SegmentedButtons
        label="Browser action"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'click', label: 'Click' },
          { value: 'type', label: 'Type' },
          { value: 'scroll', label: 'Scroll' },
          { value: 'screenshot', label: 'Screenshot' },
        ]}
      />
      <div className="relative mt-1 h-[232px] overflow-hidden bg-[#f4ebfd] p-5">
        <div className="flex h-11 items-center bg-white px-3 text-sm outline-2 outline-[#4b04d3]">
          {typed ? 'invoice' : 'Search billing'}
        </div>
        <div className="mt-3 h-[136px] overflow-hidden">
          <ul
            className={cn(
              'm-0 list-none p-0 transition-transform duration-500 ease-out',
              scrolled && '-translate-y-[92px]'
            )}
          >
            {INVOICES.map((item) => (
              <li
                key={item}
                className="mb-1 flex h-[42px] items-center justify-between bg-white px-3 text-sm"
              >
                <span>{item}</span>
                <span className="text-[#4d4a57]">PDF</span>
              </li>
            ))}
          </ul>
        </div>

        {tab === 'screenshot' && (
          <div className="oz-swap-in absolute inset-2 flex items-end justify-end border-4 border-[#4b04d3]">
            <span className="bg-[#4b04d3] px-3 py-2 text-sm font-semibold text-white">
              Screenshot saved
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function ProveDemo() {
  const rows: Array<[string, string]> = [
    ['Source', 'example.com/pricing'],
    ['Tier', 'LITE, a direct fetch'],
    ['Cost', 'One retrieval'],
  ];

  return (
    <div className="relative overflow-hidden bg-[#f4ebfd] p-5 md:h-[280px] md:p-7">
      <p className="m-0 max-w-[440px] text-xl leading-snug font-semibold tracking-[-0.02em] md:text-2xl">
        “The Team plan costs $59 per seat, billed monthly.”
      </p>
      <dl className="relative m-0 mt-8 grid max-w-[420px] grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-[#4d4a57]">{k}</dt>
            <dd className="m-0 font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="absolute -right-16 -bottom-16 hidden size-[260px] text-[#4b04d3] md:block"
      >
        <path
          d="M12 2V5.2M12 18.8V22M2 12H5.2M18.8 12H22"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="6.25" stroke="currentColor" strokeWidth="1.85" />
        <circle cx="12" cy="12" r="2.4" fill="#4b04d3" />
      </svg>
    </div>
  );
}

const BENTO_SPANS = [
  'lg:col-span-7',
  'lg:col-span-5',
  'lg:col-span-5',
  'lg:col-span-7',
] as const;

export function AgentsBento() {
  const cards = [
    {
      title: 'Retrieve any page',
      text: 'Clean markdown, structured data, or a screenshot, through one API or MCP call.',
      demo: <RetrieveDemo />,
    },
    {
      title: 'Watch what matters',
      text: 'Subscribe to sources; get notified when facts change, not when pages wiggle.',
      demo: <WatchDemo />,
    },
    {
      title: 'Act, don’t just read',
      text: 'Click, type, scroll, and screenshot through sandboxed browser sessions.',
      demo: <ActDemo />,
    },
    {
      title: 'Prove every answer',
      text: 'Each response carries a certificate: which sources, which tier, what it cost.',
      demo: <ProveDemo />,
    },
  ];

  return (
    <section id="agents" className="w-full bg-[#4b04d3] py-[72px] text-white md:py-[128px]">
      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px]">
        <h2 className="max-w-[1000px] text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] md:text-[3.25rem] lg:text-[4rem]">
          Give your agents eyes on the live web.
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

        <p className="mt-12 max-w-[1100px] text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-white md:mt-16 md:text-[2rem]">
          Works with Claude, GPT, open-weight models, and any MCP-compatible agent — including
          models running on your own hardware.
        </p>
      </div>
    </section>
  );
}
