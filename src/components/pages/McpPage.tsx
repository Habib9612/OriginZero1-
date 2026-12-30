import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { McpSection } from '@/src/components/sections/mcp-section';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { PageHero } from '@/src/components/shared/page';

export function McpPage() {
  const { navigate } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <PageHero
          eyebrow="MODEL CONTEXT PROTOCOL"
          variant="ink"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'MCP Server' },
          ]}
          title="Connect any MCP-compatible agent in one config block."
          subline="Streamable HTTP transport at /mcp with header-only Bearer or X-API-Key authentication, tenant isolation, and full trace inspection."
          ctas={[
            { label: 'Get API Key', href: '/register', variant: 'lime' },
            { label: 'Read MCP Docs', href: '/docs#mcp', variant: 'secondary' },
          ]}
        />
        <McpSection />
      </main>
      <SiteFooter />
    </div>
  );
}
