import { TargetCanvas } from '@/src/components/sections/target-canvas';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function FinalCta() {
  const { navigate } = useCustomerAuth();

  return (
    <section className="pt-[88px] md:pt-[144px]">
      <div className="mx-auto w-full max-w-[1552px] px-[20px] text-center md:px-[32px]">
        <h2 className="mx-auto max-w-[1080px] text-balance text-[2.625rem] leading-[1.06] font-semibold tracking-[-0.04em] text-[#0e0d14] md:text-[4rem] lg:text-[5.25rem]">
          Stop fetching pages. Start receiving knowledge.
        </h2>

        <div className="mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row">
          <a
            href="/register"
            onClick={(e) => {
              e.preventDefault();
              navigate('/register');
            }}
            className="inline-flex h-14 cursor-pointer items-center justify-center border border-[#4b04d3] bg-[#4b04d3] px-6 py-2 text-base font-semibold whitespace-nowrap text-white no-underline transition-colors duration-[180ms] hover:border-[#0e0d14] hover:bg-[#0e0d14] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4b04d3]"
          >
            Start free — no card required
          </a>
          <a
            href="mailto:engineering@originzero.dev?subject=Self-hosting%20OriginZero"
            className="inline-flex h-14 cursor-pointer items-center justify-center border border-[#0e0d14] bg-transparent px-6 py-2 text-base font-semibold whitespace-nowrap text-[#0e0d14] no-underline transition-colors duration-[180ms] hover:bg-[#0e0d14] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4b04d3]"
          >
            Talk to us about self-hosting
          </a>
        </div>

        <p className="mt-6 text-base leading-[1.5938rem] text-[#0e0d14]">
          Free tier: 10,000 monthly retrievals, 1 Knowledge Space, full pipeline access.
        </p>
      </div>

      <div className="relative mt-4 h-[330px] overflow-clip md:h-[560px]">
        <TargetCanvas className="absolute top-0 left-1/2 w-[660px] -translate-x-1/2 md:w-[1120px]" />
      </div>
    </section>
  );
}
