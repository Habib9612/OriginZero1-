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
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#FAFAFA] py-20 sm:py-28"
    >
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-[680px]">
          <h2 className="text-[clamp(1.85rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Security and honesty built in. Not bolted on.
          </h2>
          <p className="mt-4 text-[1.125rem] leading-[1.6] text-[#56585D]">
            Every capability below is verifiable in the repository and published inside our machine-readable discovery documents — with no fabricated benchmarks or testimonials.
          </p>
        </div>

        {/* Clean hairline spec strip */}
        <dl className="mt-12 grid grid-cols-2 gap-8 border-y border-[#101116]/12 py-7 lg:grid-cols-4">
          {architectureSpecs.map((spec) => (
            <div key={spec.label}>
              <dt className="text-[12px] text-[#56585D]">{spec.label}</dt>
              <dd className="mt-1 text-[17px] font-semibold text-[#101116]">
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Two clean editorial columns without boxy borders */}
        <div className="mt-14 grid gap-12 lg:grid-cols-2 lg:gap-16">
          <div>
            <h3 className="text-[18px] font-semibold text-[#101116]">
              Implemented now
            </h3>
            <ul className="mt-5 space-y-3.5 text-[15px] leading-[1.6] text-[#101116]">
              {capabilityStatus.implemented.map((item) => (
                <li key={item} className="flex items-start gap-3">
                  <Check className="mt-1 size-4 shrink-0 text-[#01654C]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-[18px] font-semibold text-[#101116]">
              Operational boundaries &amp; optional modules
            </h3>
            <ul className="mt-5 divide-y divide-[#101116]/10 border-t border-[#101116]/10 text-[15px] leading-[1.6] text-[#56585D]">
              {capabilityStatus.boundaries.map((item) => (
                <li key={item} className="py-3">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Simple hairline doc links replacing boxed pathway grid */}
        <div className="mt-16 grid gap-x-10 gap-y-2 border-t border-[#101116]/12 pt-10 sm:grid-cols-2 lg:grid-cols-4">
          {DOC_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={(e) => {
                e.preventDefault();
                navigate(link.href);
              }}
              className="group flex items-start justify-between gap-3 py-3 text-left transition-colors"
            >
              <div>
                <p className="text-[16px] font-semibold text-[#101116] group-hover:text-[#4A54B8] transition-colors">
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
