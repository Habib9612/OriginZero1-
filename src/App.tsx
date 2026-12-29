import { useEffect, useState } from 'react';
import { ThemeProvider } from '@/src/components/providers/theme-provider';
import { CustomerAuthProvider, useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { CustomerAuthView } from '@/src/components/auth/CustomerAuthView';
import { ConsoleShell } from '@/src/components/dashboard/ConsoleShell';
import { StudioShell } from '@/src/components/studio/StudioShell';
import { resolvePostAuthPath } from '@/src/components/shared/productRouting';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { Hero } from '@/src/components/sections/hero';
import { TwoTrackSection } from '@/src/components/sections/two-track';
import { LogoCloud } from '@/src/components/sections/logo-cloud';
import { IntelligencePillars } from '@/src/components/sections/intelligence-pillars';
import { Features } from '@/src/components/sections/features';
import { ModelIntelligenceWorkflow } from '@/src/components/sections/model-intelligence-workflow';
import { PlatformPathways } from '@/src/components/sections/platform-pathways';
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
import { TrustPage } from '@/src/pages/TrustPage';

function LandingPage() {
  const [volume, setVolume] = useState('100k – 1M requests / mo');

  return (
    <div id="top" className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <Hero />
        <TwoTrackSection />
        <LogoCloud />
        <IntelligencePillars />
        <Features />
        <ModelIntelligenceWorkflow />
        <PlatformPathways />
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

function getTargetDashboardPath(ctx: {
  user?: { defaultOrgId: string | null } | null;
  activeOrg?: { orgId: string; productIntent?: 'agents' | 'models' | null } | null;
  organizations?: Array<{ orgId: string; productIntent?: 'agents' | 'models' | null }>;
}): '/studio' | '/console' {
  // Priority: URL ?product -> user.defaultOrgId org intent -> organizations[0] intent -> /console
  return resolvePostAuthPath({
    user: ctx.user,
    activeOrg: ctx.activeOrg,
    organizations: ctx.organizations,
  });
}

export function OriginZeroRouter() {
  const { ready, authenticated, user, activeOrg, organizations, routePath, navigate } =
    useCustomerAuth();

  useEffect(() => {
    if (
      ready &&
      authenticated &&
      (routePath === '/login' || routePath === '/register' || routePath === '/signup')
    ) {
      navigate(getTargetDashboardPath({ user, activeOrg, organizations }));
    }
  }, [ready, authenticated, user, activeOrg, organizations, routePath, navigate]);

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
  if (routePath === '/trust') {
    return <TrustPage />;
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

  if (routePath === '/login' || routePath === '/register' || routePath === '/signup') {
    if (!ready) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-background font-mono text-xs text-muted-foreground">
          <div className="size-5 animate-spin rounded-full border-2 border-border border-t-brand-accent" aria-hidden="true" />
          <span>Initializing workspace session...</span>
        </div>
      );
    }
    if (authenticated) {
      const target = getTargetDashboardPath({ user, activeOrg, organizations });
      return target === '/studio' ? <StudioShell /> : <ConsoleShell />;
    }
    const isSignup = routePath === '/register' || routePath === '/signup';
    return <CustomerAuthView initialMode={isSignup ? 'register' : 'login'} />;
  }

  if (routePath === '/studio' || routePath.startsWith('/studio/')) {
    if (!ready) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-background font-mono text-xs text-muted-foreground">
          <div className="size-5 animate-spin rounded-full border-2 border-border border-t-[#0F766E]" aria-hidden="true" />
          <span>Loading OriginZero Model Studio...</span>
        </div>
      );
    }
    return authenticated ? (
      <StudioShell />
    ) : (
      <CustomerAuthView initialMode="login" defaultProduct="models" />
    );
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
