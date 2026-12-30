import { CheckCircle2, Clock, FileText, Lock, Server, ShieldCheck } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
} from '@/src/components/shared/page';

export function TrustPage() {
  const { navigate } = useCustomerAuth();

  const controls = [
    {
      title: 'SSRF Shield & Zero-Egress Sidecar',
      summary:
        'Every outbound fetch resolves and pins DNS before connecting, blocks RFC 1918 private networks, loopback, link-local, and cloud metadata IPs (169.254.169.254), and re-validates redirects. The optional Python extraction sidecar runs on an internal-only Docker network with no outbound internet egress.',
      icon: ShieldCheck,
    },
    {
      title: 'AES-256-GCM Credential Vault',
      summary:
        'Connector tokens and external model keys are encrypted with AES-256-GCM using unique 12-byte random IVs and tenant/provider-bound Authenticated Data (AAD). If the master key is missing or weak, encryption fails closed rather than storing plaintext.',
      icon: Lock,
    },
    {
      title: 'Strict Tenant Isolation & Fail-Closed Guards',
      summary:
        'API keys use header-only auth with constant-time verification and tenant/project scoping. Production startup refuses to boot with weak session secrets or missing PostgreSQL config, and admin routes require ORIGINZERO_ADMIN_KEY or platform admin privileges.',
      icon: Server,
    },
    {
      title: 'Sandboxed Agent Actions (Off by Default)',
      summary:
        'Interactive LIVE-tier browser actions are disabled unless explicitly enabled. When enabled, requests are capped at 10 actions and 5s waits, blocked from password/card/SSN/CVV/PIN inputs, restricted to the starting domain, and redacted as [REDACTED] in traces.',
      icon: FileText,
    },
  ];

  const retentionTiers = [
    { plan: 'Free', days: '30 days' },
    { plan: 'Developer', days: '60 days' },
    { plan: 'Pro', days: '90 days' },
    { plan: 'Business', days: '180 days' },
    { plan: 'Enterprise', days: '365 days' },
  ];

  const roadmap = [
    {
      label: 'SOC 2 Type I / II',
      status: 'Planned (not certified)',
      detail: 'Core technical controls (RBAC, AES-256-GCM vault, SSRF shield, audit logs) are live. Formal external audit is planned post-design-partner phase.',
      done: false,
    },
    {
      label: 'GDPR & Data Subject Requests',
      status: 'In Progress',
      detail: 'Plan retention limits, URL/header redaction, cache invalidation, and privacy-safe funnel metadata are implemented. Full DSR export/erasure is currently operator-assisted via engineering@originzero.dev.',
      done: false,
    },
    {
      label: 'Data Residency (Self-Hosted)',
      status: 'Available Today',
      detail: 'Deploy OriginZero, PostgreSQL, and Valkey inside your own VPC or region using docker-compose.prod.yml with your own encryption keys.',
      done: true,
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="TRUST CENTER"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Trust Center' },
          ]}
          title="Plain-English security, data handling, and honest compliance status."
          subline="Every control listed on this page maps directly to active code in the OriginZero repository. We do not claim certifications we do not hold."
        />

        <PageSection tone="white" eyebrow="Active Controls" title="Implemented and verified in code.">
          <BentoGrid columns={2}>
            {controls.map((c, idx) => (
              <BentoItem key={c.title} span="half">
                <SectionReveal delay={idx * 0.06} className="h-full">
                  <FeatureCard icon={c.icon} title={c.title} description={c.summary} />
                </SectionReveal>
              </BentoItem>
            ))}
          </BentoGrid>
        </PageSection>

        <PageSection tone="stone" eyebrow="Data Retention" title="Data Retention by Plan" description="Configured per subscription tier in our billing store. Sensitive query parameters and authentication headers are redacted before retrieval history is persisted.">
          <SectionReveal>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {retentionTiers.map((tier) => (
                <div
                  key={tier.plan}
                  className="border border-oz-line bg-oz-white p-5"
                >
                  <div className="text-xs font-medium text-oz-muted">{tier.plan}</div>
                  <div className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-oz-ink">
                    {tier.days}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-5 mb-0 text-xs leading-relaxed text-oz-muted">
              Self-serve deletion exists today for cache invalidation (<code>POST /api/cache/invalidate</code>), session revocation, and API key revocation. Automated one-click full account export/erasure APIs are on our roadmap.
            </p>
          </SectionReveal>
        </PageSection>

        <PageSection tone="white" eyebrow="Compliance Roadmap" title="Transparent status of security attestations and privacy programs.">
          <SectionReveal>
            <div className="border border-oz-line bg-oz-white px-6 md:px-8">
              <div className="divide-y divide-oz-line">
                {roadmap.map((item) => (
                  <div key={item.label} className="flex flex-col gap-2 py-5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="max-w-[680px]">
                      <div className="flex items-center gap-2 text-sm font-semibold text-oz-ink">
                        {item.done ? (
                          <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                        ) : (
                          <Clock className="size-4 text-warning" aria-hidden="true" />
                        )}
                        <span>{item.label}</span>
                      </div>
                      <p className="mt-1.5 mb-0 text-xs leading-relaxed text-oz-muted">{item.detail}</p>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-semibold text-oz-indigo">
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </SectionReveal>
        </PageSection>

        <PageSection tone="stone" innerClassName="py-12 md:py-16">
          <SectionReveal>
            <div className="border border-oz-line bg-oz-white p-6 md:p-8">
              <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                Responsible Disclosure &amp; DSR Contact
              </h2>
              <p className="mt-2 mb-0 text-sm leading-relaxed text-oz-muted">
                Report security vulnerabilities or submit GDPR data subject requests to{' '}
                <a
                  href="mailto:engineering@originzero.dev"
                  className="font-semibold text-oz-indigo hover:underline"
                >
                  engineering@originzero.dev
                </a>
                . Detailed technical references are published in <code>docs/SECURITY.md</code>,{' '}
                <code>docs/DATA_HANDLING.md</code>, and <code>docs/COMPLIANCE_ROADMAP.md</code>.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <a
                  href="/resources/security"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/resources/security');
                  }}
                  className="inline-flex min-h-11 items-center rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
                >
                  View Security Overview
                </a>
                <a
                  href="/privacy"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/privacy');
                  }}
                  className="inline-flex min-h-11 items-center rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
                >
                  Privacy Policy
                </a>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
