import { CheckCircle2, Clock, FileText, Lock, Server, ShieldCheck } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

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
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1160px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
              className="hover:text-[#101116]"
            >
              Home
            </a>
            <span>/</span>
            <span className="font-medium text-blue-600">Trust Center</span>
          </div>

          <div className="mt-8 max-w-[760px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Trust Center
            </p>
            <h1 className="mt-3 text-[clamp(2.2rem,4vw,3.4rem)] leading-[1.08] font-semibold tracking-[-0.03em] text-[#101116]">
              Plain-English security, data handling, and honest compliance status.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#56585D]">
              Every control listed on this page maps directly to active code in the OriginZero repository. We do not claim certifications we do not hold.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2">
            {controls.map((c) => {
              const Icon = c.icon;
              return (
                <section
                  key={c.title}
                  className="rounded-2xl border border-[#101116]/10 bg-white p-7 shadow-sm"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <Icon className="size-5" />
                  </div>
                  <h2 className="mt-4 text-lg font-bold text-[#101116]">{c.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#56585D]">{c.summary}</p>
                </section>
              );
            })}
          </div>

          <section className="mt-12 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <h2 className="text-xl font-bold text-[#101116]">Data Retention by Plan</h2>
            <p className="mt-1.5 text-sm text-[#56585D]">
              Configured per subscription tier in our billing store. Sensitive query parameters and authentication headers are redacted before retrieval history is persisted.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {retentionTiers.map((tier) => (
                <div
                  key={tier.plan}
                  className="rounded-xl border border-[#101116]/10 bg-[#FAFAFA] p-4"
                >
                  <div className="text-xs font-medium text-[#56585D]">{tier.plan}</div>
                  <div className="mt-1 font-mono text-base font-semibold text-[#101116]">
                    {tier.days}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-[#56585D]">
              Self-serve deletion exists today for cache invalidation (<code>POST /api/cache/invalidate</code>), session revocation, and API key revocation. Automated one-click full account export/erasure APIs are on our roadmap.
            </p>
          </section>

          <section className="mt-12 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <h2 className="text-xl font-bold text-[#101116]">Compliance Roadmap</h2>
            <p className="mt-1.5 text-sm text-[#56585D]">
              Transparent status of security attestations and privacy programs.
            </p>
            <div className="mt-6 divide-y divide-[#101116]/10">
              {roadmap.map((item) => (
                <div key={item.label} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="max-w-[680px]">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#101116]">
                      {item.done ? (
                        <CheckCircle2 className="size-4 text-emerald-600" />
                      ) : (
                        <Clock className="size-4 text-amber-600" />
                      )}
                      <span>{item.label}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#56585D]">{item.detail}</p>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-medium text-[#56585D]">
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="mt-12 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <h2 className="text-xl font-bold text-[#101116]">Responsible Disclosure & DSR Contact</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#56585D]">
              Report security vulnerabilities or submit GDPR data subject requests to{' '}
              <a
                href="mailto:engineering@originzero.dev"
                className="font-medium text-blue-600 hover:underline"
              >
                engineering@originzero.dev
              </a>
              . Detailed technical references are published in <code>docs/SECURITY.md</code>,{' '}
              <code>docs/DATA_HANDLING.md</code>, and <code>docs/COMPLIANCE_ROADMAP.md</code>.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a
                href="/resources/security"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/resources/security');
                }}
                className="inline-flex items-center rounded-lg border border-[#101116]/15 bg-white px-4 py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-50"
              >
                View Security Overview
              </a>
              <a
                href="/privacy"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/privacy');
                }}
                className="inline-flex items-center rounded-lg border border-[#101116]/15 bg-white px-4 py-2 text-xs font-semibold text-[#101116] hover:bg-neutral-50"
              >
                Privacy Policy
              </a>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
