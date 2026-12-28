const AUDIENCES = [
  {
    title: 'AI agents',
    description:
      'Connect via the Streamable HTTP MCP server at /mcp. Six schema-validated tools return clean Markdown, JSON-LD metadata, and source freshness headers.',
  },
  {
    title: 'Platform teams',
    description:
      'Enforce SSRF socket pinning, RFC1918 and metadata IP blocking, HMAC-SHA256 API keys, and project-scoped quotas from one central control plane.',
  },
  {
    title: 'Engineers',
    description:
      'Send one request to POST /api/retrieve with a routing policy. Every response explains which layer ran, what was cached, and why it escalated.',
  },
];

export function LogoCloud() {
  return (
    <section className="border-t border-[#101116]/10 bg-[#FAFAFA] py-14 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[680px]">
          <h2 className="text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            One retrieval layer. Built for the whole stack.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            Stop sending every page straight to a headless browser. OriginZero selects the lightest layer that can read the source reliably.
          </p>
        </div>

        <div className="mt-10 grid gap-8 sm:mt-14 sm:grid-cols-2 md:grid-cols-3 md:gap-12">
          {AUDIENCES.map((item, idx) => (
            <div
              key={item.title}
              className={`border-t border-[#101116]/15 pt-5 sm:pt-6 ${idx === 2 ? 'sm:col-span-2 md:col-span-1' : ''}`}
            >
              <span className="font-mono text-[12px] text-[#56585D] tabular-nums">
                0{idx + 1}
              </span>
              <h3 className="mt-3 text-[19px] font-semibold text-[#101116] sm:text-[20px]">
                {item.title}
              </h3>
              <p className="mt-2.5 text-[14.5px] leading-[1.65] text-[#56585D] sm:text-[15px]">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
