import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { McpSection } from '@/src/components/sections/mcp-section';

export function McpPage() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main className="flex-1">
        <McpSection />
      </main>
      <SiteFooter />
    </div>
  );
}
