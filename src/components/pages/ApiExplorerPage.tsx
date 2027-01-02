import { ExternalLink } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { ApiExplorer } from '@/src/components/api-explorer/ApiExplorer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { PageHero } from '@/src/components/shared/page';

export function ApiExplorerPage() {
  const { navigate } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116] flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <PageHero
          eyebrow="OPENAPI 3.1 & LIVE CONSOLE"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'API Explorer' },
          ]}
          title="Interactive API Explorer"
          subline="Execute real API calls against your tenant, inspect structured JSON responses, and generate runnable cURL, TypeScript, or Python code."
        >
          <a
            href="/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
          >
            <span>Download OpenAPI Spec</span>
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </PageHero>

        <section
          aria-label="Live API Explorer"
          className="bg-[#FAFAFA] py-10 sm:py-14"
        >
          <div className="mx-auto max-w-[1320px] px-4 sm:px-8">
            <ApiExplorer />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
