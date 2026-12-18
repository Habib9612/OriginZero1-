import { Plus } from 'lucide-react';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { faqData } from '@/src/data/home';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function Faq() {
  const { navigate } = useCustomerAuth();

  return (
    <section id="faq" className="scroll-mt-20 border-t border-border py-20 sm:py-28">
      <div className="container-page grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <SectionHeading
            align="left"
            eyebrow={faqData.eyebrow}
            title={faqData.title}
            description={faqData.description}
          />
          <a
            href="/#access"
            onClick={(e) => {
              e.preventDefault();
              navigate('/#access');
            }}
            className="mt-6 inline-flex text-sm font-medium text-brand-accent hover:underline"
          >
            Request engineering walkthrough →
          </a>
        </div>

        <div className="divide-y divide-border border-y border-border">
          {faqData.items.map((item, i) => (
            <details key={item.question} name="oz-faq" className="group" open={i === 0}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-left font-medium text-foreground transition-colors hover:text-brand-accent focus-visible:outline-2 focus-visible:outline-offset-4 [&::-webkit-details-marker]:hidden">
                <span>{item.question}</span>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card transition-transform duration-300 group-open:rotate-45 group-open:border-brand-accent/40 group-open:text-brand-accent">
                  <Plus className="size-3.5" aria-hidden="true" />
                </span>
              </summary>
              <p className="max-w-xl pb-6 text-sm leading-relaxed text-muted-foreground sm:text-base">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
