import { useState } from 'react';
import { TargetCanvas } from '@/src/components/sections/target-canvas';

const FACT_UPDATES = [
  { source: 'example.com/pricing', name: 'Team plan', from: '$49', to: '$59' },
  { source: 'docs.example.com', name: 'Rate limit', from: '100', to: '120' },
  { source: 'example.com/refunds', name: 'Refund window', from: '14 days', to: '30 days' },
] as const;

const PILLARS = [
  { title: 'For agents', text: 'Subscribe once, receive verified fact-deltas forever.' },
  {
    title: 'For training',
    text: 'Stale records get flagged automatically — retrain on what changed, not everything.',
  },
  { title: 'For everyone', text: 'Every delta is signed and provenance-certified.' },
] as const;

export function DeltaPush() {
  const [pulseCount, setPulseCount] = useState(0);
  const current = FACT_UPDATES[pulseCount % FACT_UPDATES.length];

  return (
    <section className="relative isolate overflow-clip bg-[#0e0d14] py-[88px] text-white md:py-[144px]">
      <div className="relative z-10 mx-auto w-full max-w-[1552px] px-[20px] text-center md:px-[32px]">
        <h2 className="mx-auto max-w-[1000px] text-balance text-[2.625rem] leading-[1.06] font-semibold tracking-[-0.04em] md:text-[4rem] lg:text-[5.25rem]">
          The web pushes changes to you.
        </h2>
        <p className="mx-auto mt-7 max-w-[720px] text-lg leading-[1.55] tracking-[-0.005em] text-white">
          OriginZero watches the sources your AI depends on — and pushes signed updates the moment
          a fact changes. Your agents stop guessing. Your training data stops rotting.
        </p>
      </div>

      <div className="relative mt-16 flex h-[540px] items-center justify-center md:mt-24 md:h-[900px]">
        <TargetCanvas
          dark
          pulse={pulseCount}
          className="absolute top-1/2 left-1/2 w-[680px] -translate-x-1/2 -translate-y-1/2 md:w-[1060px]"
        />

        <div
          key={pulseCount}
          className="oz-swap-in relative w-[300px] bg-white p-6 text-[#0e0d14] shadow-[0_30px_80px_-45px_rgba(0,0,0,0.44)] md:w-[360px] md:p-7"
        >
          <p className="text-sm leading-5 text-[#4d4a57]">{current.source}</p>
          <p className="mt-3 mb-0 text-lg font-semibold">{current.name}</p>
          <p className="m-0 mt-1 flex items-baseline gap-3 text-4xl font-semibold tracking-[-0.03em] tabular-nums">
            <s className="text-xl font-normal text-[#4d4a57]">{current.from}</s>
            <span>{current.to}</span>
          </p>
          <p className="mt-4 text-sm leading-5 text-[#0e0d14]">
            Signed by OriginZero. Sent to your agents and your training set.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setPulseCount((c) => c + 1)}
          className="absolute bottom-0 inline-flex h-14 cursor-pointer items-center justify-center border border-[#c2ee3a] bg-[#c2ee3a] px-6 py-2 text-base font-semibold text-[#0e0d14] transition-colors duration-[180ms] hover:border-[#0e0d14] hover:bg-[#0e0d14] hover:text-[#c2ee3a] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c2ee3a] md:bottom-10"
        >
          Change another fact
        </button>
      </div>

      <div className="relative z-10 mx-auto mt-20 grid w-full max-w-[1552px] gap-10 px-[20px] md:mt-28 md:grid-cols-3 md:gap-12 md:px-[32px]">
        {PILLARS.map((item) => (
          <div key={item.title}>
            <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-white md:text-[2rem]">
              {item.title}
            </h3>
            <p className="mt-3 max-w-[380px] text-lg leading-[1.55] tracking-[-0.005em] text-white">
              {item.text}
            </p>
          </div>
        ))}
      </div>

      <div className="relative z-10 mx-auto mt-16 w-full max-w-[1552px] px-[20px] md:mt-24 md:px-[32px]">
        <p className="max-w-[1100px] text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-white md:text-[2rem]">
          Nobody else can say this — because nobody else built the retrieval engine, the memory, and
          the verification underneath it.
        </p>
      </div>
    </section>
  );
}
