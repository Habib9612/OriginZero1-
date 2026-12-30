import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function MeasuredProof() {
  const { navigate } = useCustomerAuth();

  return (
    <section className="w-full py-[72px] md:py-[128px]">
      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px]">
        <h2 className="text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] text-[#0e0d14] md:text-[3.25rem] lg:text-[4rem]">
          Measured, not marketed.
        </h2>

        <div className="mt-6 grid gap-12 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-8">
            <p className="m-0 -ml-[0.04em] text-[34vw] leading-[0.95] font-semibold tracking-[-0.07em] text-[#4b04d3] tabular-nums lg:text-[min(23vw,380px)]">
              ~90%
            </p>
            <h3 className="max-w-[720px] text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-[#0e0d14] md:text-[2rem]">
              cheaper than render-everything on cacheable pages (benchmarked, reproducible)
            </h3>
          </div>

          <div className="grid gap-10 lg:col-span-4">
            <div>
              <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-[#0e0d14] md:text-[2rem]">
                Every request explained
              </h3>
              <p className="mt-3 text-lg leading-[1.55] tracking-[-0.005em] text-[#0e0d14]">
                Tier chosen, cost, quality score, all auditable.
              </p>
            </div>

            <div>
              <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-[#0e0d14] md:text-[2rem]">
                Zero bypassing
              </h3>
              <p className="mt-3 text-lg leading-[1.55] tracking-[-0.005em] text-[#0e0d14]">
                We don’t defeat CAPTCHAs or paywalls; we find the legitimate path or tell you there
                isn’t one.
              </p>
            </div>

            <div>
              <a
                href="/docs"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/docs');
                }}
                className="inline-flex h-14 cursor-pointer items-center justify-center border border-[#0e0d14] bg-transparent px-6 py-2 text-base font-semibold whitespace-nowrap text-[#0e0d14] no-underline transition-colors duration-[180ms] hover:bg-[#0e0d14] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4b04d3]"
              >
                See the full benchmark methodology
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
