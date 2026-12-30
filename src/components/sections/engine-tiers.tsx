import { useState } from 'react';
import { cn } from '@/src/lib/utils';

const TIERS = [
  {
    name: 'GHOST',
    text: 'Already seen it? Serve it from cache. Nearly free.',
    sizeClass: 'h-3 w-[7%] lg:h-[28px]',
    desktopHeightPx: 28,
  },
  {
    name: 'LITE',
    text: 'A fast direct fetch. Pennies.',
    sizeClass: 'h-3 w-[18%] lg:h-[84px]',
    desktopHeightPx: 84,
  },
  {
    name: 'EDGE',
    text: 'Checks the page actually contains real content, not a login wall or an empty shell.',
    sizeClass: 'h-3 w-[38%] lg:h-[168px]',
    desktopHeightPx: 168,
  },
  {
    name: 'LIVE',
    text: 'A real browser, used only when nothing else works.',
    sizeClass: 'h-3 w-full lg:h-[420px]',
    desktopHeightPx: 420,
  },
] as const;

const REQUEST_SCENARIOS = [
  {
    label: 'A page it has seen',
    why: 'The page has not changed since the last read, so the saved copy was served.',
  },
  {
    label: 'A plain docs page',
    why: 'There was no saved copy. A direct fetch returned the whole page.',
  },
  {
    label: 'A page that looks empty',
    why: 'The fetch looked thin. The check found the real content inside the page.',
  },
  {
    label: 'A page built by scripts',
    why: 'The check found an empty shell, so a browser was opened to read it.',
  },
] as const;

export function EngineTiers() {
  const [selectedIndex, setSelectedIndex] = useState(1);
  const scenario = REQUEST_SCENARIOS[selectedIndex];
  const activeTier = TIERS[selectedIndex];

  return (
    <section>
      <div className="relative mx-auto w-full max-w-[1552px] px-[20px] pt-[72px] md:px-[32px] md:pt-[128px] lg:min-h-[900px]">
        <div className="relative z-10 lg:max-w-[980px]">
          <h2 className="text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] text-[#0e0d14] md:text-[3.25rem] lg:text-[4rem]">
            One engine. Four ways to read the web. Always the cheapest that works.
          </h2>

          <div className="mt-8">
            <p className="mb-3 text-base leading-[1.5938rem] font-semibold text-[#0e0d14]">
              Send it a request
            </p>
            <div role="group" aria-label="Example request" className="flex flex-wrap gap-1">
              {REQUEST_SCENARIOS.map((opt, idx) => (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={idx === selectedIndex}
                  onClick={() => setSelectedIndex(idx)}
                  className={cn(
                    'min-h-11 cursor-pointer px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
                    idx === selectedIndex
                      ? 'bg-[#0e0d14] text-white'
                      : 'bg-[#f4ebfd] text-[#0e0d14] hover:bg-[#dec8f8]'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-12 lg:absolute lg:inset-x-8 lg:bottom-0 lg:mt-0">
          <ol className="relative m-0 flex list-none flex-col gap-8 p-0 pb-12 lg:grid lg:grid-cols-4 lg:items-end lg:gap-3 lg:pb-0">
            {TIERS.map((tier, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <li key={tier.name} aria-current={isSelected ? 'true' : undefined}>
                  <h3 className="m-0 text-2xl leading-tight font-semibold tracking-[-0.02em] text-[#0e0d14]">
                    {tier.name}
                  </h3>
                  <p className="mt-1 max-w-[300px] text-base leading-[1.5938rem] text-[#0e0d14] lg:mb-14">
                    {tier.text}
                  </p>
                  <div
                    className={cn(
                      'relative mt-4 transition-colors delay-100 duration-300 lg:mt-0 lg:!w-full',
                      tier.sizeClass,
                      idx < selectedIndex && 'bg-[#0e0d14]',
                      idx === selectedIndex && 'bg-[#4b04d3]',
                      idx > selectedIndex && 'bg-[#dec8f8]'
                    )}
                  >
                    {isSelected && (
                      <div
                        aria-hidden="true"
                        className="absolute -top-9 left-0 hidden size-9 border-[9px] border-[#0e0d14] bg-[#c2ee3a] lg:block"
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="bg-[#0e0d14] text-white">
        <div className="mx-auto grid w-full max-w-[1552px] gap-10 px-[20px] py-14 md:px-[32px] md:py-20 lg:grid-cols-12 lg:items-center">
          <p className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] md:text-[2rem] lg:col-span-7">
            Most platforms open a browser for everything. Ours opens one only when it has to — and
            shows you the receipt for every decision.
          </p>

          <div
            aria-live="polite"
            className="block bg-white p-[20px] text-[#0e0d14] md:p-[28px] lg:col-span-4 lg:col-start-9"
          >
            <div key={selectedIndex} className="oz-swap-in lg:min-h-[176px]">
              <p className="text-sm leading-5 text-[#4d4a57]">Receipt</p>
              <p className="mt-2 mb-0 text-2xl font-semibold tracking-[-0.02em]">
                Answered by {activeTier.name}
              </p>
              <p className="mt-2 text-base leading-[1.5938rem] text-[#0e0d14]">{scenario.why}</p>
              <p className="mt-4 text-base leading-[1.5938rem] font-semibold text-[#0e0d14]">
                Browser: {selectedIndex === 3 ? 'opened' : 'not opened'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
