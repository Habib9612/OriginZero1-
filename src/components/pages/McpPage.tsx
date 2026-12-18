import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { McpSection } from '@/src/components/sections/mcp-section';

export function McpPage() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <McpSection />
      </main>
      <SiteFooter />
    </div>
  );
}
