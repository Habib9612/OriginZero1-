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
import { ConsoleShowcase } from '@/src/components/sections/console-showcase';
import { SdkSection } from '@/src/components/sections/sdk-section';
import { Testimonials } from '@/src/components/sections/testimonials';
import { Faq } from '@/src/components/sections/faq';
import { Cta } from '@/src/components/sections/cta';

// Dedicated multi-page components
import { PricingPage } from '@/src/components/pages/PricingPage';
import { ApiPage } from '@/src/components/pages/ApiPage';
import { McpPage } from '@/src/components/pages/McpPage';
import { DocsPage } from '@/src/components/pages/DocsPage';
import { LegalPage } from '@/src/components/pages/LegalPage';

function LandingPage() {
  const [volume, setVolume] = useState('100k – 1M requests / mo');

  return (
    <div id="top" className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <Hero />
        <LogoCloud />
        <Features />
        <ConsoleShowcase />
        <SdkSection />
        <Testimonials />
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

  if (routePath === '/pricing') {
    return <PricingPage />;
  }
  if (routePath === '/api' || routePath === '/api-docs') {
    return <ApiPage />;
  }
  if (routePath === '/mcp') {
    return <McpPage />;
  }
  if (routePath === '/docs' || routePath === '/documentation') {
    return <DocsPage />;
  }
  if (routePath === '/privacy') {
    return <LegalPage kind="privacy" />;
  }
  if (routePath === '/terms') {
    return <LegalPage kind="terms" />;
  }
  if (routePath === '/acceptable-use') {
    return <LegalPage kind="acceptable-use" />;
  }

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
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-background font-mono text-xs text-muted-foreground">
          <div className="size-5 animate-spin rounded-full border-2 border-border border-t-brand-accent" aria-hidden="true" />
          <span>Initializing workspace session...</span>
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
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-background font-mono text-xs text-muted-foreground">
          <div className="size-5 animate-spin rounded-full border-2 border-border border-t-brand-accent" aria-hidden="true" />
          <span>Loading OriginZero workspace...</span>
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
