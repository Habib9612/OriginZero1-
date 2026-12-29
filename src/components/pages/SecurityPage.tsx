import { Check, Lock, ShieldCheck, Key, FileCheck, EyeOff, Server } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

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
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Resources</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">Security & Trust</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Enterprise Trust & Compliance
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Security built into every layer.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              OriginZero is engineered from the ground up to handle confidential enterprise data safely. Learn how we safeguard your private knowledge, credentials, and model inference pipelines.
            </p>
          </div>

          <div className="mt-16 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((p) => {
              const Icon = p.icon;
              return (
                <div key={p.title} className="rounded-2xl border border-[#101116]/10 bg-white p-7 shadow-sm">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <Icon className="size-5" />
                  </div>
                  <h3 className="mt-5 text-lg font-bold text-[#101116]">{p.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#56585D]">{p.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-16 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-[#101116]">
                  Compliance &amp; Audit Readiness
                </h2>
                <p className="mt-2 text-xs text-[#56585D]">
                  Technical foundations are implemented in code. Formal third-party certifications are not yet held.
                </p>
              </div>
              <a
                href="/trust"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/trust');
                }}
                className="inline-flex items-center rounded-lg border border-[#101116]/15 bg-[#FAFAFA] px-3.5 py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-100"
              >
                Open Trust Center &rarr;
              </a>
            </div>
            <div className="mt-6 grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-[#101116]/8 bg-[#FAFAFA] p-5">
                <span className="font-mono text-xs font-bold text-[#101116]">SOC 2 (Planned)</span>
                <p className="mt-1 text-xs text-[#56585D]">RBAC, audit logs, AES-256-GCM vault, and SSRF protection are live; external audit is planned post-pilot.</p>
              </div>
              <div className="rounded-xl border border-[#101116]/8 bg-[#FAFAFA] p-5">
                <span className="font-mono text-xs font-bold text-[#101116]">GDPR (In Progress)</span>
                <p className="mt-1 text-xs text-[#56585D]">Plan retention tiers, redaction, and operator-assisted DSR export/erasure are documented at /trust.</p>
              </div>
              <div className="rounded-xl border border-[#101116]/8 bg-[#FAFAFA] p-5">
                <span className="font-mono text-xs font-bold text-[#101116]">Data Residency (Self-Hosted)</span>
                <p className="mt-1 text-xs text-[#56585D]">Run the full stack inside your own VPC or region with docker-compose.prod.yml and your own keys.</p>
              </div>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
