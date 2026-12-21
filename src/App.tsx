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
import { PlatformPathways } from '@/src/components/sections/platform-pathways';
import { IntelligencePillars } from '@/src/components/sections/intelligence-pillars';
import { ModelIntelligenceWorkflow } from '@/src/components/sections/model-intelligence-workflow';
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
import { ModelIntelligencePage } from '@/src/components/pages/ModelIntelligencePage';
import { WebIntelligencePage } from '@/src/components/pages/WebIntelligencePage';
import { TemporalIntelligencePage } from '@/src/components/pages/TemporalIntelligencePage';
import { CapabilityDetailPage, type CapabilitySlug } from '@/src/components/pages/CapabilityDetailPage';
import { TypeScriptSdkPage } from '@/src/components/pages/TypeScriptSdkPage';
import { PythonSdkPage } from '@/src/components/pages/PythonSdkPage';
import { ApiExplorerPage } from '@/src/components/pages/ApiExplorerPage';
import { UseCasesPage } from '@/src/components/pages/UseCasesPage';
import { SecurityPage } from '@/src/components/pages/SecurityPage';

function LandingPage() {
  const [volume, setVolume] = useState('100k – 1M requests / mo');

  return (
    <div id="top" className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="outline-none">
        {/* Original Hero */}
        <Hero />
        {/* Original Social Proof */}
        <LogoCloud />
        {/* Original Web Intelligence Features */}
        <Features />
        {/* Original Platform Architecture Pathways */}
        <PlatformPathways />
        {/* ADDED: Three Continuous Intelligence Engines */}
        <IntelligencePillars />
        {/* ADDED: 6-Stage End-to-End AI Model Intelligence Pipeline */}
        <ModelIntelligenceWorkflow />
        {/* Original Console Showcase */}
        <ConsoleShowcase />
        {/* Expanded SDK Section with both Web Retrieval & Model Intelligence */}
        <SdkSection />
        {/* Original Testimonials */}
        <Testimonials />
        {/* Original FAQ */}
        <Faq />
        {/* Original Access CTA Form */}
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

  // Public marketing & capability routes
  if (routePath === '/product/model-intelligence') {
    return <ModelIntelligencePage />;
  }
  if (routePath === '/product/web-intelligence') {
    return <WebIntelligencePage />;
  }
  if (routePath === '/product/temporal-intelligence') {
    return <TemporalIntelligencePage />;
  }

  // Capability subpages
  const capabilitySlugs: CapabilitySlug[] = [
    'connectors',
    'data-vault',
    'knowledge-spaces',
    'retrieval-engine',
    'ai-workspace',
    'training-studio',
    'evaluation',
    'model-ops',
  ];
  for (const slug of capabilitySlugs) {
    if (routePath === `/product/${slug}`) {
      return <CapabilityDetailPage slug={slug} />;
    }
  }

  // Developer subpages
  if (routePath === '/developers/typescript-sdk') {
    return <TypeScriptSdkPage />;
  }
  if (routePath === '/developers/python-sdk') {
    return <PythonSdkPage />;
  }
  if (routePath === '/developers/api-explorer') {
    return <ApiExplorerPage />;
  }

  // Resource subpages
  if (routePath === '/resources/use-cases') {
    return <UseCasesPage />;
  }
  if (routePath === '/resources/security') {
    return <SecurityPage />;
  }

  // Standard routes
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
