import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { TargetCanvas } from '@/src/components/sections/target-canvas';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { fetchPublicConfig } from '@/src/lib/publicConfig';
import { cn } from '@/src/lib/utils';

type HeroMode = 'agents' | 'models';

export function Hero() {
  const { navigate } = useCustomerAuth();
  const [mode, setMode] = useState<HeroMode>('agents');
  const [userLocked, setUserLocked] = useState(false);
  const [waitlistEnabled, setWaitlistEnabled] = useState(false);

  useEffect(() => {
    void fetchPublicConfig().then((cfg) => setWaitlistEnabled(cfg.waitlistEnabled));
  }, []);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (userLocked || reduced) return;

    const timer = window.setInterval(() => {
      setMode((prev) => (prev === 'agents' ? 'models' : 'agents'));
    }, 5200);
    return () => window.clearInterval(timer);
  }, [userLocked]);

  const handleModeSelect = (next: HeroMode) => {
    setUserLocked(true);
    setMode(next);
  };

  return (
    <section className="relative isolate pb-[500px] pt-8 lg:pb-0 lg:pt-0">
      <div className="absolute inset-0 -z-10 overflow-clip">
        <TargetCanvas
          accent={mode}
          className="absolute bottom-[-84px] left-1/2 w-[590px] -translate-x-1/2 lg:bottom-auto lg:left-[91%] lg:top-1/2 lg:w-[min(88vw,1420px)] lg:-translate-y-1/2"
        />
      </div>

      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px] lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-8">
        <div className="max-w-[720px]">
          <h1 className="oz-hero-in text-balance text-[2.375rem] leading-[1.08] font-semibold tracking-[-0.04em] text-[#0e0d14] md:text-[3.5rem] xl:text-[4.25rem]">
            <span className="block">One platform.</span>
            <span className="block text-balance">Live web data for your AI agents.</span>
            <span className="block text-balance">Governed training data for your AI models.</span>
          </h1>

          <p
            style={{ ['--hero-at' as string]: '0.15s' }}
            className="oz-hero-in mt-6 max-w-[620px] text-base leading-[1.5938rem] text-[#0e0d14] md:text-lg md:leading-[1.55]"
          >
            OriginZero does two things nobody else does together: it gives AI agents verified,
            always-fresh access to the live web — and it turns that same verified data into
            governed training sets for the models you own. Your agents stop guessing. Your models
            stop going stale.
          </p>

          <div
            style={{ ['--hero-at' as string]: '0.3s' }}
            className="oz-hero-in mt-8 grid max-w-[640px] gap-3 sm:grid-cols-2"
          >
            <a
              href="/register?product=agents"
              onClick={(e) => {
                e.preventDefault();
                navigate('/register?product=agents');
              }}
              className="group/button box-border flex h-auto min-h-[calc(1lh+18px)] flex-col items-stretch justify-center gap-1 border border-[#4b04d3] bg-[#4b04d3] p-5 text-left text-base font-semibold text-white no-underline transition-[background-color,border-color,color] duration-[180ms] hover:border-[#0e0d14] hover:bg-[#0e0d14] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4b04d3]"
            >
              <span className="flex items-center justify-between gap-3 text-lg">
                <span>{waitlistEnabled ? 'Join waitlist' : 'Build for Agents'}</span>
                <ArrowRight
                  className="size-5 transition-transform duration-200 group-hover/button:translate-x-1"
                  aria-hidden="true"
                />
              </span>
              <span className="text-sm leading-5 font-normal">
                Live web retrieval, watches, and verified answers
              </span>
            </a>

            <a
              href="/register?product=models"
              onClick={(e) => {
                e.preventDefault();
                navigate('/register?product=models');
              }}
              className="group/button box-border flex h-auto min-h-[calc(1lh+18px)] flex-col items-stretch justify-center gap-1 border border-[#c2ee3a] bg-[#c2ee3a] p-5 text-left text-base font-semibold text-[#0e0d14] no-underline transition-[background-color,border-color,color] duration-[180ms] hover:border-[#0e0d14] hover:bg-[#0e0d14] hover:text-[#c2ee3a] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0e0d14]"
            >
              <span className="flex items-center justify-between gap-3 text-lg">
                <span>{waitlistEnabled ? 'Join waitlist' : 'Train Your Models'}</span>
                <ArrowRight
                  className="size-5 transition-transform duration-200 group-hover/button:translate-x-1"
                  aria-hidden="true"
                />
              </span>
              <span className="text-sm leading-5 font-normal">
                Governed datasets, fine-tuning, and distillation
              </span>
            </a>
          </div>

          <p
            style={{ ['--hero-at' as string]: '0.4s' }}
            className="oz-hero-in mt-6 text-sm leading-5 font-medium text-[#0e0d14]"
          >
            Self-hostable · Your keys · Your models · Your data never leaves your walls
          </p>
        </div>
      </div>

      <div
        style={{ ['--hero-at' as string]: '0.55s' }}
        className="oz-hero-in absolute inset-x-5 bottom-8 mx-auto max-w-[380px] lg:inset-x-auto lg:right-8 lg:bottom-12 lg:w-[380px] 2xl:right-[max(2rem,calc((100vw-1488px)/2))]"
      >
        <div className="block w-full bg-white p-[15px] text-[#0e0d14] shadow-[0_30px_80px_-45px_rgba(0,0,0,0.44)] md:p-[21px]">
          <div role="group" aria-label="Show the same fact as" className="flex flex-wrap gap-1">
            <button
              type="button"
              aria-pressed={mode === 'agents'}
              onClick={() => handleModeSelect('agents')}
              className={cn(
                'min-h-11 cursor-pointer px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
                mode === 'agents'
                  ? 'bg-[#0e0d14] text-white'
                  : 'bg-[#f4ebfd] text-[#0e0d14] hover:bg-[#dec8f8]'
              )}
            >
              Your agent reads
            </button>
            <button
              type="button"
              aria-pressed={mode === 'models'}
              onClick={() => handleModeSelect('models')}
              className={cn(
                'min-h-11 cursor-pointer px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4b04d3]',
                mode === 'models'
                  ? 'bg-[#0e0d14] text-white'
                  : 'bg-[#f4ebfd] text-[#0e0d14] hover:bg-[#dec8f8]'
              )}
            >
              Your model learns
            </button>
          </div>

          <div key={mode} className="oz-swap-in mt-5 min-h-[158px]">
            {mode === 'agents' ? (
              <>
                <pre className="m-0 whitespace-pre-wrap font-mono text-sm leading-6 text-[#0e0d14]">
                  {`# Rate limits\n\nThe standard plan allows\n120 requests a minute.`}
                </pre>
                <p className="mt-4 text-sm leading-5 text-[#4d4a57]">
                  Read live from docs.example.com and sent back as clean Markdown.
                </p>
              </>
            ) : (
              <>
                <p className="text-base leading-[1.5938rem] font-semibold text-[#0e0d14]">
                  How many requests does the standard plan allow?
                </p>
                <p className="mt-1 text-base leading-[1.5938rem] text-[#0e0d14]">
                  120 a minute.
                </p>
                <p className="mt-4 text-sm leading-5 text-[#4d4a57]">
                  Source docs.example.com, license tagged, approved by a person. Ready to train on.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
