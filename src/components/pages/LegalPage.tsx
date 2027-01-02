import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';

export type LegalDocumentKind = 'privacy' | 'terms' | 'refunds' | 'acceptable-use';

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
        heading: '4. Data retention & self-serve deletion',
        body: [
          'You may revoke API keys, remove projects, or permanently purge your workspace, user account, sessions, vault documents, spaces, datasets, and retrieval history from Workspace Settings (DELETE /api/account) at any time.',
          'For compliance exports or manual operator assistance, contact engineering@originzero.dev.',
        ],
      },
    ],
  },
  refunds: {
    title: 'Refund & Cancellation Policy',
    subtitle: 'Clear subscription cancellation, overage billing, and refund terms for OriginZero workspaces.',
    updated: 'December 2026',
    sections: [
      {
        heading: '1. Plan cancellations',
        body: [
          'You may downgrade or cancel a paid OriginZero plan at any time before the next billing cycle renews. Paid features remain active through the end of the current prepaid billing period.',
        ],
      },
      {
        heading: '2. Eligible refunds',
        body: [
          'First-time paid subscriptions canceled within 14 days of initial purchase are eligible for a full refund upon request.',
          'Duplicate charges, billing calculation errors, or prolonged verified platform outages are refunded or credited automatically once confirmed.',
        ],
      },
      {
        heading: '3. Metered usage & renewals',
        body: [
          'Usage charges incurred from completed API requests, Knowledge Space indexing jobs, or fine-tuning runs prior to cancellation are non-refundable except in cases of verified service malfunction or billing error.',
        ],
      },
      {
        heading: '4. How to request a refund',
        body: [
          'Email engineering@originzero.dev from the billing owner email with your workspace ID and invoice number. Approved refunds are processed back to the original payment method within 5 to 10 business days.',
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
    { kind: 'privacy', href: '/legal/privacy', label: 'Privacy Policy' },
    { kind: 'terms', href: '/legal/terms', label: 'Terms of Service' },
    { kind: 'refunds', href: '/legal/refunds', label: 'Refund Policy' },
    { kind: 'acceptable-use', href: '/legal/acceptable-use', label: 'Acceptable Use' },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow={`LEGAL · LAST UPDATED ${doc.updated.toUpperCase()}`}
          variant="light"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Legal' },
            { label: doc.title },
          ]}
          title={doc.title}
          subline={doc.subtitle}
        >
          <nav aria-label="Legal documents" className="flex flex-wrap gap-2">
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
                    ? 'inline-flex min-h-10 items-center border border-oz-ink bg-oz-ink px-4 text-xs font-semibold text-oz-white'
                    : 'inline-flex min-h-10 items-center border border-oz-line bg-oz-white px-4 text-xs font-semibold text-oz-muted transition-colors hover:border-oz-indigo hover:text-oz-ink'
                }
              >
                {item.label}
              </a>
            ))}
          </nav>
        </PageHero>

        <PageSection tone="white" bordered={false}>
          <div className="max-w-[780px] space-y-10">
            {doc.sections.map((section) => (
              <SectionReveal key={section.heading}>
                <section className="space-y-3 border-b border-oz-line/70 pb-8 last:border-b-0">
                  <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                    {section.heading}
                  </h2>
                  {section.body.map((paragraph) => (
                    <p key={paragraph} className="m-0 text-[15.5px] leading-[1.7] text-oz-muted">
                      {paragraph}
                    </p>
                  ))}
                </section>
              </SectionReveal>
            ))}
          </div>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
