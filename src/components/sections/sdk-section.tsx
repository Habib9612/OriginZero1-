import { Check } from 'lucide-react';
import { SdkQuickstart } from '@/src/components/SdkQuickstart';
import { SectionHeading } from '@/src/components/shared/section-heading';

const sdkHighlights = [
  'Strict TypeScript definitions and Zod schema validation',
  'Async & sync Python clients for LangChain, CrewAI, and FastAPI',
  'Deterministic routing explanations and latency traces on every response',
];

export function SdkSection() {
  return (
    <section id="sdk" className="scroll-mt-20 border-t border-border py-20 sm:py-28">
      <div className="container-page grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <SectionHeading
            align="left"
            eyebrow="Developer Experience"
            title="One clean client. Zero scraper maintenance."
            description="Drop OriginZero into your agent pipeline in minutes. Socket-level SSRF guards, exponential retries, and structured formatting work out of the box."
          />
          <ul className="mt-7 space-y-3 text-sm text-muted-foreground">
            {sdkHighlights.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-brand-accent" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-7">
          <SdkQuickstart />
        </div>
      </div>
    </section>
  );
}
