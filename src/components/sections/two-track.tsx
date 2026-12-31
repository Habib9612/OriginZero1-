import { ArrowRight, Cpu, Globe } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function TwoTrackSection() {
  const { navigate } = useCustomerAuth();

  return (
    <section
      aria-label="Choose your product"
      className="border-t border-[#101116]/10 bg-white py-12 sm:py-16"
    >
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="grid gap-5 md:grid-cols-2 lg:gap-6">
          <div className="flex flex-col justify-between rounded-none border border-[#101116]/10 bg-[#FAFAFA] p-6 transition-colors hover:border-[#101116]/25 sm:p-8">
            <div>
              <div className="flex size-10 items-center justify-center rounded-none bg-[#101116] text-white">
                <Globe className="size-5" aria-hidden="true" />
              </div>
              <h2 className="mt-5 text-[22px] font-semibold tracking-[-0.02em] text-[#101116]">
                For AI Agents
              </h2>
              <p className="mt-2.5 text-[15px] leading-[1.6] text-[#56585D]">
                Give your agent live web access. One API, one MCP config — reads any page at the
                lowest cost.
              </p>
            </div>
            <a
              href="/signup?product=agents"
              onClick={(e) => {
                e.preventDefault();
                navigate('/signup?product=agents');
              }}
              className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#101116] transition-colors hover:text-[#4A54B8]"
            >
              <span>Start with Web Retrieval</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>

          <div className="flex flex-col justify-between rounded-none border border-[#101116]/10 bg-[#FAFAFA] p-6 transition-colors hover:border-[#101116]/25 sm:p-8">
            <div>
              <div className="flex size-10 items-center justify-center rounded-none bg-[#101116] text-white">
                <Cpu className="size-5" aria-hidden="true" />
              </div>
              <h2 className="mt-5 text-[22px] font-semibold tracking-[-0.02em] text-[#101116]">
                For AI Teams
              </h2>
              <p className="mt-2.5 text-[15px] leading-[1.6] text-[#56585D]">
                Turn your company&apos;s knowledge into datasets and fine-tuned models. Connect
                sources, approve training data, measure results.
              </p>
            </div>
            <a
              href="/signup?product=models"
              onClick={(e) => {
                e.preventDefault();
                navigate('/signup?product=models');
              }}
              className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#101116] transition-colors hover:text-[#4A54B8]"
            >
              <span>Start with Model Studio</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
