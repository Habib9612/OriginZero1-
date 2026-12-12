import { useEffect, useState } from 'react';
import { ThemeProvider } from '@/src/components/providers/theme-provider';
import { CustomerAuthProvider, useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { CustomerAuthView } from '@/src/components/auth/CustomerAuthView';
import { ConsoleShell } from '@/src/components/dashboard/ConsoleShell';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { Hero } from '@/src/components/sections/hero';
import { LogoCloud } from '@/src/components/sections/logo-cloud';
import { Features } from '@/src/components/sections/features';
import { ArchitectureSection } from '@/src/components/sections/architecture';
import { McpSection } from '@/src/components/sections/mcp-section';
import { SdkSection } from '@/src/components/sections/sdk-section';
import { PortalSection } from '@/src/components/sections/portal-section';
import { Testimonials } from '@/src/components/sections/testimonials';
import { PricingPreview } from '@/src/components/sections/pricing-preview';
import { Faq } from '@/src/components/sections/faq';
import { Cta } from '@/src/components/sections/cta';

function LandingPage() {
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
    <div id="top" className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main>
        <Hero />
        <LogoCloud />
        <Features />
        <ArchitectureSection />
        <McpSection />
        <SdkSection />
        <PortalSection />
        <Testimonials />
        <PricingPreview onSelectTier={handleSelectTier} />
        <Faq />
        <Cta volume={volume} setVolume={setVolume} />
      </main>
      <SiteFooter />
    </div>
  );
}

function OriginZeroRouter() {
  const { ready, authenticated, routePath, navigate } = useCustomerAuth();

  useEffect(() => {
    if (ready && authenticated && (routePath === '/login' || routePath === '/register')) {
      navigate('/console');
    }
  }, [ready, authenticated, routePath, navigate]);

  if (routePath === '/verify-email') {
    return <CustomerAuthView initialMode="verify" />;
  }
  if (routePath === '/forgot-password') {
    return <CustomerAuthView initialMode="forgot" />;
  }
  if (routePath === '/reset-password') {
    return <CustomerAuthView initialMode="reset" />;
  }

  if (routePath === '/login' || routePath === '/register') {
    if (!ready) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] font-mono text-xs text-[#6B7280]">
          Initializing workspace session...
        </div>
      );
    }
    if (authenticated) {
      return <ConsoleShell />;
    }
    return <CustomerAuthView initialMode={routePath === '/register' ? 'register' : 'login'} />;
  }

  if (routePath === '/console' || routePath.startsWith('/console/')) {
    if (!ready) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] font-mono text-xs text-[#6B7280]">
          Loading OriginZero workspace...
        </div>
      );
    }
    return authenticated ? <ConsoleShell /> : <CustomerAuthView initialMode="login" />;
  }

  return <LandingPage />;
}

export default function App() {
  return (
    <ThemeProvider>
      <CustomerAuthProvider>
        <OriginZeroRouter />
      </CustomerAuthProvider>
    </ThemeProvider>
  );
}
