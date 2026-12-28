import { Plus } from 'lucide-react';
import { faqData } from '@/src/data/home';

export function Faq() {
  return (
    <section
      id="faq"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F6F4FB] py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[0.75fr_1.25fr] lg:gap-20">
          <div>
            <h2 className="text-[clamp(1.65rem,3.4vw,2.6rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
              Technical questions.
            </h2>
            <p className="mt-3.5 max-w-[40ch] text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4">
              Straightforward details on routing, extractor isolation, MCP auth, and operational limits.
            </p>
          </div>

          <div className="min-w-0 divide-y divide-[#101116]/15 border-y border-[#101116]/15">
            {faqData.items.map((item, i) => (
              <details key={item.question} name="oz-faq" className="group" open={i === 0}>
                <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-4 py-4.5 text-left text-[15px] font-medium leading-snug text-[#101116] transition-colors hover:text-[#4A54B8] sm:gap-6 sm:py-5 sm:text-[16px] [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{item.question}</span>
                  <Plus
                    className="size-4 shrink-0 text-[#56585D] transition-transform duration-200 group-open:rotate-45 group-open:text-[#101116]"
                    aria-hidden="true"
                  />
                </summary>
                <p className="max-w-[62ch] pb-5 text-[14.5px] leading-[1.65] text-[#56585D] break-words sm:pb-6 sm:text-[15px]">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
