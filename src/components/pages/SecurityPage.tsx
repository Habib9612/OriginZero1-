import { EyeOff, FileCheck, Key, Lock, Server, ShieldCheck } from 'lucide-react';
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

export function SecurityPage() {
  const { navigate } = useCustomerAuth();

  const PILLARS = [
    {
      title: 'Zero Credential Exposure',
      desc: 'All third-party credentials (Notion API keys, Slack tokens, Google OAuth, Postgres connection strings) are encrypted using AES-256-GCM. Secret keys never appear in client responses, logs, or telemetry.',
      icon: Key,
    },
    {
      title: 'Socket-Level SSRF Defense',
      desc: 'OriginZero strictly isolates outbound web fetches. Resolved IP addresses are verified at the socket level against RFC 1918 private ranges, AWS/GCP metadata endpoints (169.254.169.254), and loopback interfaces.',
      icon: ShieldCheck,
    },
    {
      title: 'Multi-Tenant RBAC & Isolation',
      desc: 'Organizations, projects, and Knowledge Spaces enforce strict role-based access control. Unprivileged users cannot view document snippets, vector embeddings, or inference outputs from restricted spaces.',
      icon: Lock,
    },
    {
      title: 'Automated PII Redaction',
      desc: 'Built-in regex and NER filters automatically detect and redact Social Security Numbers, emails, phone numbers, credit card details, and API tokens before document chunks are passed to inference models.',
      icon: EyeOff,
    },
    {
      title: 'Tamper-Evident Audit Logs',
      desc: 'Every file ingestion, connector sync, configuration change, and model inference generates a cryptographically stamped audit record in PostgreSQL/SQLite for compliance reporting and forensic inspection.',
      icon: FileCheck,
    },
    {
      title: 'Private Cloud & Fully Offline Deployment',
      desc: 'For enterprise customers requiring strict data sovereignty, OriginZero can be deployed within single-tenant private clouds or fully offline on-premise Docker environments with your own encryption keys.',
      icon: Server,
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="ENTERPRISE TRUST & COMPLIANCE"
          variant="ink"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Resources' },
            { label: 'Security & Trust' },
          ]}
          title="Security built into every layer."
          subline="OriginZero is engineered from the ground up to handle confidential enterprise data safely. Learn how we safeguard your private knowledge, credentials, and model inference pipelines."
          ctas={[
            { label: 'Open Trust Center', href: '/trust', variant: 'lime' },
            { label: 'Acceptable Use Policy', href: '/acceptable-use', variant: 'secondary' },
          ]}
        />

        <PageSection tone="white" eyebrow="Security Pillars" title="Controls enforced by code, never bypassed.">
          <BentoGrid columns={3}>
            {PILLARS.map((p, idx) => (
              <BentoItem key={p.title} span="third">
                <SectionReveal delay={idx * 0.06} className="h-full">
                  <FeatureCard icon={p.icon} title={p.title} description={p.desc} />
                </SectionReveal>
              </BentoItem>
            ))}
          </BentoGrid>
        </PageSection>

        <PageSection tone="stone">
          <SectionReveal>
            <div className="border border-oz-line bg-oz-white p-6 md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                    Compliance &amp; Audit Readiness
                  </h2>
                  <p className="mt-2 mb-0 text-sm text-oz-muted">
                    Technical foundations are implemented in code. Formal third-party certifications are not yet held.
                  </p>
                </div>
                <a
                  href="/trust"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/trust');
                  }}
                  className="inline-flex min-h-11 items-center rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
                >
                  Open Trust Center &rarr;
                </a>
              </div>
              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                <div className="border border-oz-line bg-oz-stone/50 p-5">
                  <span className="font-mono text-xs font-semibold text-oz-ink">SOC 2 (Planned)</span>
                  <p className="mt-1.5 mb-0 text-xs leading-relaxed text-oz-muted">RBAC, audit logs, AES-256-GCM vault, and SSRF protection are live; external audit is planned post-pilot.</p>
                </div>
                <div className="border border-oz-line bg-oz-stone/50 p-5">
                  <span className="font-mono text-xs font-semibold text-oz-ink">GDPR (In Progress)</span>
                  <p className="mt-1.5 mb-0 text-xs leading-relaxed text-oz-muted">Plan retention tiers, redaction, and operator-assisted DSR export/erasure are documented at /trust.</p>
                </div>
                <div className="border border-oz-line bg-oz-stone/50 p-5">
                  <span className="font-mono text-xs font-semibold text-oz-ink">Data Residency (Self-Hosted)</span>
                  <p className="mt-1.5 mb-0 text-xs leading-relaxed text-oz-muted">Run the full stack inside your own VPC or region with docker-compose.prod.yml and your own keys.</p>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
