import { Plus } from 'lucide-react';
import { faqData } from '@/src/data/home';

export function Faq() {
  return (
    <section
      id="faq"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F6F4FB] py-20 sm:py-28"
    >
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-[0.75fr_1.25fr] lg:gap-20">
          <div>
            <h2 className="text-[clamp(1.85rem,3.4vw,2.6rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
              Technical questions.
            </h2>
            <p className="mt-4 max-w-[40ch] text-[1rem] leading-[1.6] text-[#56585D]">
              Straightforward details on routing, extractor isolation, MCP auth, and operational limits.
            </p>
          </div>

          <div className="divide-y divide-[#101116]/15 border-y border-[#101116]/15">
            {faqData.items.map((item, i) => (
              <details key={item.question} name="oz-faq" className="group" open={i === 0}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-left text-[16px] font-medium text-[#101116] transition-colors hover:text-[#4A54B8] [&::-webkit-details-marker]:hidden">
                  <span>{item.question}</span>
                  <Plus
                    className="size-4 shrink-0 text-[#56585D] transition-transform duration-200 group-open:rotate-45 group-open:text-[#101116]"
                    aria-hidden="true"
                  />
                </summary>
                <p className="max-w-[62ch] pb-6 text-[15px] leading-[1.65] text-[#56585D]">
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
