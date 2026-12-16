import { useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Reveal } from '@/src/components/shared/reveal';
import { buttonVariants } from '@/src/components/ui/button';
import { siteConfig } from '@/src/config/site';
import { ctaData } from '@/src/data/home';
import { cn } from '@/src/lib/utils';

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
      setSubmittedEmail(email.trim());
    } catch {
      setFormError('Network error while submitting request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="access" className="scroll-mt-20 border-t border-border bg-background py-20 sm:py-28">
      <div className="container-page">
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl border border-border bg-card px-6 py-14 text-foreground shadow-float sm:px-14 sm:py-20">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-28 -right-28 size-80 rounded-full bg-brand-accent/10 blur-3xl"
            />
            <div className="relative grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <p className="font-mono text-xs font-medium tracking-[0.14em] text-brand-accent uppercase">
                  Developer Pilot Access
                </p>
                <h2 className="mt-4 font-heading text-3xl leading-[1.06] font-semibold tracking-[-0.035em] text-foreground [text-wrap:balance] sm:text-5xl">
                  {ctaData.title}
                </h2>
                <p className="mt-5 text-base leading-relaxed text-muted-foreground sm:text-lg">
                  {ctaData.description}
                </p>
                <p className="mt-6 font-mono text-xs text-muted-foreground">
                  Instant API issuance · 5,000 free monthly credits · Direct engineering support
                </p>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-2xl border border-border bg-secondary/70 p-6 text-foreground shadow-subtle sm:p-8">
                  {submittedEmail ? (
                    <div className="py-4">
                      <div className="flex items-center gap-2.5 text-emerald-600">
                        <CheckCircle2 className="size-5" />
                        <h3 className="font-display text-lg font-semibold text-foreground">
                          Pilot Application Received
                        </h3>
                      </div>
                      <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                        Queued <span className="font-mono text-foreground">{submittedEmail}</span> for{' '}
                        <span className="font-medium text-foreground">{workload}</span> ({volume}).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSubmittedEmail(null);
                          setEmail('');
                        }}
                        className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-5 cursor-pointer')}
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
                        <label htmlFor="access-email" className="mb-1.5 block font-mono text-xs text-muted-foreground">
                          Work Email
                        </label>
                        <input
                          id="access-email"
                          name="email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="developer@company.com"
                          className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor="access-workload" className="mb-1.5 block font-mono text-xs text-muted-foreground">
                            Primary Workload
                          </label>
                          <select
                            id="access-workload"
                            value={workload}
                            onChange={(e) => setWorkload(e.target.value)}
                            className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                          >
                            <option>Research & Autonomous RAG</option>
                            <option>Market & Competitive Monitoring</option>
                            <option>Workflow & Browser Automation</option>
                            <option>Structured Scraping Pipelines</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor="access-volume" className="mb-1.5 block font-mono text-xs text-muted-foreground">
                            Monthly Volume
                          </label>
                          <select
                            id="access-volume"
                            value={volume}
                            onChange={(e) => setVolume(e.target.value)}
                            className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none"
                          >
                            <option>Under 100k requests / mo</option>
                            <option>100k – 1M requests / mo</option>
                            <option>1M – 10M requests / mo</option>
                            <option>10M+ requests / mo</option>
                          </select>
                        </div>
                      </div>

                      {formError && (
                        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-mono text-xs text-red-800">
                          {formError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className={cn(buttonVariants({ size: 'xl' }), 'w-full cursor-pointer')}
                      >
                        <span>{submitting ? 'Submitting...' : 'Join Waitlist'}</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
