import { useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { siteConfig } from '@/src/config/site';
import { submitWaitlistToFirestore } from '@/src/lib/firestoreSync';

export function Cta({
  volume,
  setVolume,
}: {
  volume: string;
  setVolume: (v: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [workload, setWorkload] = useState('Research & Autonomous RAG');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Please enter a valid work email address.');
      return;
    }

    setSubmitting(true);
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const referralCode = urlParams.get('ref')?.trim() || undefined;
      const utmSource = urlParams.get('utm_source')?.trim() || undefined;
      const utmCampaign = urlParams.get('utm_campaign')?.trim() || undefined;
      const signupPage = window.location.pathname || '/';

      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          workload,
          volume,
          referralCode,
          utmSource,
          utmCampaign,
          signupPage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Could not submit request. Please try again.');
        return;
      }
      await submitWaitlistToFirestore({
        email: email.trim(),
        workload: `${workload} (${volume})`,
        url: window.location.href,
      }).catch(() => {});
      setSubmittedEmail(email.trim());
    } catch {
      setFormError('Network error while submitting request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id="access"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F1F3F7] py-16 sm:py-24 lg:py-28"
    >
      <div className="mx-auto flex max-w-[680px] flex-col items-center px-4 text-center sm:px-8">
        <Logo href="#top" className="ml-0 mb-5 sm:mb-7" />

        <h2 className="text-[clamp(1.85rem,4.4vw,3.4rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
          Your agents. Your web infrastructure.
        </h2>

        <p className="mt-4 max-w-[50ch] text-[1rem] leading-[1.6] text-[#56585D] sm:text-[1.125rem]">
          Request pilot access to the web retrieval API, Model Studio pipeline, dashboards, and MCP server.
        </p>

        <div className="mt-8 w-full max-w-[540px] rounded-[16px] border border-[#101116]/10 bg-white p-5 text-left shadow-[0_20px_50px_-35px_rgba(0,0,0,0.28)] sm:mt-10 sm:p-7">
          {submittedEmail ? (
            <div className="py-2">
              <div className="flex items-center gap-2 text-[#01654C]">
                <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
                <h3 className="text-[17px] font-semibold text-[#101116]">
                  Request received
                </h3>
              </div>
              <p className="mt-2 text-[14px] leading-relaxed text-[#56585D] break-words">
                Queued <span className="font-mono text-[#101116] break-all">{submittedEmail}</span> for{' '}
                {workload} ({volume}).
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmittedEmail(null);
                  setEmail('');
                }}
                className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center rounded-none border border-[#101116]/25 px-4 text-[13.5px] font-medium text-[#101116] hover:border-[#101116] cursor-pointer sm:min-h-[40px] sm:w-auto sm:text-[13px]"
              >
                Submit another request
              </button>
            </div>
          ) : (
            <form
              action={siteConfig.waitlistActionUrl}
              method="POST"
              {...(siteConfig.waitlistKey ? { 'data-waitlist-key': siteConfig.waitlistKey } : {})}
              onSubmit={handleSubmit}
              className="space-y-4"
            >
              <div>
                <label htmlFor="access-email" className="mb-1.5 block text-[13px] font-medium text-[#101116]">
                  Work email
                </label>
                <input
                  id="access-email"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="h-11 w-full rounded-none border border-[#101116]/20 bg-[#FAFAFA] px-3.5 text-[16px] text-[#101116] placeholder:text-[#56585D]/60 focus:border-[#101116] focus:bg-white focus:outline-none sm:text-[14px]"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="access-workload" className="mb-1.5 block text-[13px] font-medium text-[#101116]">
                    Primary workload
                  </label>
                  <select
                    id="access-workload"
                    value={workload}
                    onChange={(e) => setWorkload(e.target.value)}
                    className="h-11 w-full rounded-none border border-[#101116]/20 bg-[#FAFAFA] px-3 text-[16px] text-[#101116] focus:border-[#101116] focus:bg-white focus:outline-none sm:text-[13px]"
                  >
                    <option>Research & Autonomous RAG</option>
                    <option>Market & Competitive Monitoring</option>
                    <option>Workflow & Browser Automation</option>
                    <option>Structured Scraping Pipelines</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="access-volume" className="mb-1.5 block text-[13px] font-medium text-[#101116]">
                    Monthly volume
                  </label>
                  <select
                    id="access-volume"
                    value={volume}
                    onChange={(e) => setVolume(e.target.value)}
                    className="h-11 w-full rounded-none border border-[#101116]/20 bg-[#FAFAFA] px-3 text-[16px] text-[#101116] focus:border-[#101116] focus:bg-white focus:outline-none sm:text-[13px]"
                  >
                    <option>Under 100k requests / mo</option>
                    <option>100k – 1M requests / mo</option>
                    <option>1M – 10M requests / mo</option>
                    <option>10M+ requests / mo</option>
                  </select>
                </div>
              </div>

              {formError && (
                <p role="alert" className="rounded-none border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-none bg-[#101116] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-85 disabled:opacity-60 cursor-pointer"
              >
                <span>{submitting ? 'Submitting...' : 'Request API access'}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
