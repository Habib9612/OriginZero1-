import { useState } from 'react';
import { ThemeProvider } from '@/src/components/providers/theme-provider';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { Hero } from '@/src/components/sections/hero';
import { LogoCloud } from '@/src/components/sections/logo-cloud';
import { Features } from '@/src/components/sections/features';
import { ArchitectureSection } from '@/src/components/sections/architecture';
import { SdkSection } from '@/src/components/sections/sdk-section';
import { PortalSection } from '@/src/components/sections/portal-section';
import { Testimonials } from '@/src/components/sections/testimonials';
import { PricingPreview } from '@/src/components/sections/pricing-preview';
import { Faq } from '@/src/components/sections/faq';
import { Cta } from '@/src/components/sections/cta';

export default function App() {
  const [volume, setVolume] = useState('100k – 1M requests / mo');

  const handleSelectTier = (tierName: string) => {
    if (tierName === 'Enterprise') {
      setVolume('10M+ requests / mo');
    }
    const section = document.getElementById('access');
    section?.scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => {
      const emailInput = document.getElementById('access-email') as HTMLInputElement | null;
      emailInput?.focus();
    }, 350);
  };

  return (
    <ThemeProvider>
      <div id="top" className="min-h-screen bg-background text-foreground">
        <SiteHeader />
        <main>
          <Hero />
          <LogoCloud />
          <Features />
          <ArchitectureSection />
          <SdkSection />
          <PortalSection />
          <Testimonials />
          <PricingPreview onSelectTier={handleSelectTier} />
          <Faq />
          <Cta volume={volume} setVolume={setVolume} />
        </main>
        <SiteFooter />
      </div>
    </ThemeProvider>
  );
}
