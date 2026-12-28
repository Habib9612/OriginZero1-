import { ArrowRight, Check } from 'lucide-react';
import { architectureSpecs, capabilityStatus } from '@/src/data/home';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

const DOC_LINKS = [
  { title: 'Unified API', href: '/api', note: 'Routing policies, layers, and traces' },
  { title: 'MCP Server', href: '/mcp', note: '6 Streamable HTTP tools & client config' },
  { title: 'Pricing', href: '/pricing', note: 'Usage metering & plan breakdown' },
  { title: 'Documentation', href: '/docs', note: 'Guides, auth, and deployment notes' },
];

export function Testimonials() {
  const { navigate } = useCustomerAuth();

  return (
    <section
      id="governance"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#FAFAFA] py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[680px]">
          <h2 className="text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Security and honesty built in. Not bolted on.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            Every capability below is verifiable in the repository and published inside our machine-readable discovery documents — with no fabricated benchmarks or testimonials.
          </p>
        </div>

        {/* Clean hairline spec strip */}
        <dl className="mt-10 grid grid-cols-2 gap-6 border-y border-[#101116]/12 py-6 sm:mt-12 sm:gap-8 sm:py-7 lg:grid-cols-4">
          {architectureSpecs.map((spec) => (
            <div key={spec.label} className="min-w-0">
              <dt className="text-[12px] text-[#56585D]">{spec.label}</dt>
              <dd className="mt-1 text-[15.5px] font-semibold text-[#101116] break-words sm:text-[17px]">
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Two clean editorial columns without boxy borders */}
        <div className="mt-10 grid gap-10 sm:mt-14 lg:grid-cols-2 lg:gap-16">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold text-[#101116] sm:text-[18px]">
              Implemented now
            </h3>
            <ul className="mt-4 space-y-3 text-[14.5px] leading-[1.6] text-[#101116] sm:mt-5 sm:space-y-3.5 sm:text-[15px]">
              {capabilityStatus.implemented.map((item) => (
                <li key={item} className="flex min-w-0 items-start gap-3">
                  <Check className="mt-1 size-4 shrink-0 text-[#01654C]" aria-hidden="true" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold text-[#101116] sm:text-[18px]">
              Operational boundaries &amp; optional modules
            </h3>
            <ul className="mt-4 divide-y divide-[#101116]/10 border-t border-[#101116]/10 text-[14.5px] leading-[1.6] text-[#56585D] sm:mt-5 sm:text-[15px]">
              {capabilityStatus.boundaries.map((item) => (
                <li key={item} className="py-3 break-words">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Simple hairline doc links */}
        <div className="mt-12 grid divide-y divide-[#101116]/10 border-t border-[#101116]/12 pt-4 sm:mt-16 sm:grid-cols-2 sm:gap-x-10 sm:gap-y-2 sm:divide-y-0 sm:pt-10 lg:grid-cols-4">
          {DOC_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={(e) => {
                e.preventDefault();
                navigate(link.href);
              }}
              className="group flex min-h-[56px] items-start justify-between gap-3 py-3.5 text-left transition-colors sm:min-h-0 sm:py-3"
            >
              <div>
                <p className="text-[16px] font-semibold text-[#101116] transition-colors group-hover:text-[#4A54B8]">
                  {link.title}
                </p>
                <p className="mt-1 text-[13px] text-[#56585D]">{link.note}</p>
              </div>
              <ArrowRight
                className="mt-1 size-4 shrink-0 text-[#56585D] transition-transform group-hover:translate-x-0.5 group-hover:text-[#4A54B8]"
                aria-hidden="true"
              />
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
