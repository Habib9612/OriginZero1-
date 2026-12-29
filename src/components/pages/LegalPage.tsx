import { ArrowLeft } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export type LegalDocumentKind = 'privacy' | 'terms' | 'acceptable-use';

interface LegalSection {
  heading: string;
  body: string[];
}

interface LegalDocument {
  title: string;
  subtitle: string;
  updated: string;
  sections: LegalSection[];
}

const DOCUMENTS: Record<LegalDocumentKind, LegalDocument> = {
  privacy: {
    title: 'Privacy Policy',
    subtitle: 'How OriginZero handles account credentials, retrieval logs, and operational telemetry.',
    updated: 'December 2026',
    sections: [
      {
        heading: '1. Information we process',
        body: [
          'When you create an OriginZero account, we store your email address, organization membership, project metadata, and password hash.',
          'API keys are hashed using HMAC-SHA256 before storage. Raw API keys are shown once at creation and cannot be recovered by OriginZero.',
          'When you submit URLs to the retrieval API or MCP server, we log operational telemetry (request ID, hostname, selected layer, cache status, latency, and quality score) inside the usage ledger and request history private to your workspace.',
        ],
      },
      {
        heading: '2. How we use data',
        body: [
          'We process account and request metadata solely to operate the retrieval pipeline, enforce tenant quotas and rate limits, maintain security guards, and provide trace debugging inside your console.',
          'OriginZero does not sell customer data or use private tenant retrieval histories to train third-party foundation models.',
        ],
      },
      {
        heading: '3. Subprocessors & optional services',
        body: [
          'Depending on deployment configuration, OriginZero may connect to PostgreSQL (persistence), Valkey/Redis (cache and rate limiting), Resend (transactional verification and password-reset emails), Stripe (billing), and Google Gemini (only when the optional cited research endpoint is explicitly enabled).',
          'Self-hosted deployments keep all retrieval logs and cached snapshots inside your own infrastructure.',
        ],
      },
      {
        heading: '4. Data retention & contact',
        body: [
          'You may revoke API keys, remove projects, or request deletion of your account and tenant records by contacting engineering@originzero.dev.',
        ],
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    subtitle: 'Baseline terms governing access to the OriginZero API, MCP server, and operator console.',
    updated: 'December 2026',
    sections: [
      {
        heading: '1. Accounts & credentials',
        body: [
          'You are responsible for keeping your account credentials and API keys confidential, rotating keys when compromised, and ensuring all requests issued under your keys comply with these terms.',
          'OriginZero reserves the right to enforce rate limits, concurrency caps, and plan quotas to protect platform stability across tenants.',
        ],
      },
      {
        heading: '2. Permitted use & origin boundaries',
        body: [
          'You may use OriginZero to retrieve publicly accessible web resources and syndication feeds that you are legally authorized to access and process.',
          'OriginZero deliberately respects origin access controls. You may not use the service to target private networks, circumvent paywalls or authentication walls, or conduct denial-of-service traffic.',
        ],
      },
      {
        heading: '3. Service availability & warranties',
        body: [
          'During pilot and beta releases, OriginZero is provided on an "as-is" basis without uptime SLA guarantees unless covered by a separate written enterprise agreement.',
          'Target websites change continuously; OriginZero does not guarantee that every external URL will be reachable or free of upstream access restrictions.',
        ],
      },
      {
        heading: '4. Billing & contact',
        body: [
          'Paid plans and usage overages are metered according to your workspace usage ledger. Billing disputes or enterprise inquiries can be sent to engineering@originzero.dev.',
        ],
      },
    ],
  },
  'acceptable-use': {
    title: 'Acceptable Use Policy',
    subtitle: 'Clear rules protecting target websites, network security, and OriginZero tenants.',
    updated: 'December 2026',
    sections: [
      {
        heading: '1. Prohibited targets & traffic',
        body: [
          'Probing or attempting to reach loopback addresses, RFC1918 private networks, link-local interfaces, or cloud metadata endpoints through OriginZero is strictly prohibited and blocked at the socket layer.',
          'Do not submit automated traffic intended to overload, degrade, or disrupt third-party websites.',
        ],
      },
      {
        heading: '2. Respect for access controls',
        body: [
          'OriginZero does not provide automated CAPTCHA solving, paywall circumvention, or credential stuffing. When a destination responds with HTTP 401, 403, 451, or bot challenges, requests report access_restricted rather than attempting bypass.',
          'You remain responsible for complying with applicable laws, copyright obligations, and website terms for content you retrieve.',
        ],
      },
      {
        heading: '3. Enforcement',
        body: [
          'Accounts violating this policy may be rate-limited, suspended, or terminated without notice to protect other customers and upstream network operators.',
        ],
      },
    ],
  },
};

export function LegalPage({ kind }: { kind: LegalDocumentKind }) {
  const { navigate } = useCustomerAuth();
  const doc = DOCUMENTS[kind];

  const siblingLinks: Array<{ kind: LegalDocumentKind; href: string; label: string }> = [
    { kind: 'privacy', href: '/privacy', label: 'Privacy Policy' },
    { kind: 'terms', href: '/terms', label: 'Terms of Service' },
    { kind: 'acceptable-use', href: '/acceptable-use', label: 'Acceptable Use' },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-[820px] px-5 pt-14 pb-24 sm:px-8 sm:pt-20">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#56585D] hover:text-[#101116] transition-colors"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Back to home</span>
        </a>

        <header className="mt-8 border-b border-[#101116]/12 pb-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#56585D]">
            Last updated: {doc.updated}
          </p>
          <h1 className="mt-3 text-[clamp(2rem,4vw,3rem)] leading-[1.08] font-semibold tracking-[-0.03em] text-[#101116]">
            {doc.title}
          </h1>
          <p className="mt-3 text-[1.08rem] leading-[1.6] text-[#56585D]">
            {doc.subtitle}
          </p>

          <nav aria-label="Legal documents" className="mt-6 flex flex-wrap gap-5 text-[13px] font-medium">
            {siblingLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={item.kind === kind ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.href);
                }}
                className={
                  item.kind === kind
                    ? 'text-[#101116] underline underline-offset-4'
                    : 'text-[#56585D] hover:text-[#101116]'
                }
              >
                {item.label}
              </a>
            ))}
          </nav>
        </header>

        <div className="mt-10 space-y-10">
          {doc.sections.map((section) => (
            <section key={section.heading} className="space-y-3">
              <h2 className="text-[20px] font-semibold text-[#101116]">
                {section.heading}
              </h2>
              {section.body.map((paragraph) => (
                <p key={paragraph} className="text-[15.5px] leading-[1.7] text-[#56585D]">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
