import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bot,
  Compass,
  CreditCard,
  Cpu,
  FolderKanban,
  Globe,
  Key,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Play,
  Radio,
  RefreshCw,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { ProductSwitcher } from '@/src/components/shared/ProductSwitcher';
import { getNavQuotaGate, useTenantPlan } from '@/src/components/shared/planGating';
import { MOVED_TO_STUDIO } from '@/src/components/shared/productRouting';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import { OnboardingFlow } from '@/src/components/onboarding/OnboardingFlow';
import { MountReveal } from '@/src/components/shared/page';
import { PUBLIC_LABELS } from '@/src/data/glossary';
import type { ConsoleSectionId, ProjectSummary } from '@/src/components/dashboard/types';

const OverviewSection = lazy(() => import('@/src/components/dashboard/sections/OverviewSection').then(m => ({ default: m.OverviewSection })));
const ProjectsSection = lazy(() => import('@/src/components/dashboard/sections/ProjectsSection').then(m => ({ default: m.ProjectsSection })));
const ApiKeysSection = lazy(() => import('@/src/components/dashboard/sections/ApiKeysSection').then(m => ({ default: m.ApiKeysSection })));
const PlaygroundSection = lazy(() => import('@/src/components/dashboard/sections/PlaygroundSection').then(m => ({ default: m.PlaygroundSection })));
const McpSection = lazy(() => import('@/src/components/dashboard/sections/McpSection').then(m => ({ default: m.McpSection })));
const RequestsSection = lazy(() => import('@/src/components/dashboard/sections/RequestsSection').then(m => ({ default: m.RequestsSection })));
const IntelligenceSection = lazy(() => import('@/src/components/dashboard/sections/IntelligenceSection').then(m => ({ default: m.IntelligenceSection })));
const WatchStreamSection = lazy(() => import('@/src/components/dashboard/sections/WatchStreamSection').then(m => ({ default: m.WatchStreamSection })));
const BenchmarksSection = lazy(() => import('@/src/components/dashboard/sections/BenchmarksSection').then(m => ({ default: m.BenchmarksSection })));
const BillingSection = lazy(() => import('@/src/components/dashboard/sections/BillingSection').then(m => ({ default: m.BillingSection })));
const CommercialAdminSection = lazy(() => import('@/src/components/dashboard/sections/CommercialAdminSection').then(m => ({ default: m.CommercialAdminSection })));
const PlatformAnalyticsSection = lazy(() => import('@/src/components/dashboard/sections/PlatformAnalyticsSection').then(m => ({ default: m.PlatformAnalyticsSection })));
const SettingsSection = lazy(() => import('@/src/components/dashboard/sections/SettingsSection').then(m => ({ default: m.SettingsSection })));
const IntegrationCommandCenterSection = lazy(() => import('@/src/components/dashboard/sections/IntegrationCommandCenterSection').then(m => ({ default: m.IntegrationCommandCenterSection })));
const AiDiscoverySection = lazy(() => import('@/src/components/dashboard/sections/AiDiscoverySection').then(m => ({ default: m.AiDiscoverySection })));

interface NavGroupDef {
  category: string;
  items: Array<{
    id: ConsoleSectionId;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: string;
    adminOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroupDef[] = [
  {
    category: 'Overview & Projects',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'projects', label: 'Projects', icon: FolderKanban },
    ],
  },
  {
    category: PUBLIC_LABELS.groupWebRetrieval,
    items: [
      { id: 'playground', label: 'Playground', icon: Play },
      { id: 'requests', label: 'Request History', icon: Activity },
      { id: 'intelligence', label: PUBLIC_LABELS.siteIntelligence, icon: Compass },
      { id: 'watches', label: 'Watch Stream', icon: Radio },
      { id: 'benchmarks', label: PUBLIC_LABELS.speedBenchmarks, icon: BarChart3 },
    ],
  },
  {
    category: PUBLIC_LABELS.groupForDevelopers,
    items: [
      { id: 'keys', label: 'API Keys', icon: Key },
      { id: 'mcp', label: PUBLIC_LABELS.mcpForAgents, icon: Bot },
      { id: 'integrations', label: PUBLIC_LABELS.integrations, icon: Cpu },
      { id: 'discovery', label: PUBLIC_LABELS.aiDiscovery, icon: Globe },
    ],
  },
  {
    category: 'Operations & Billing',
    items: [
      { id: 'billing', label: 'Billing', icon: CreditCard },
      { id: 'commercial-admin', label: PUBLIC_LABELS.adminBilling, icon: ShieldCheck, adminOnly: true },
      { id: 'platform-analytics', label: 'Platform Analytics', icon: BarChart3, adminOnly: true },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function resolveSectionFromPath(pathname: string): {
  section: ConsoleSectionId;
  openDocs: boolean;
  explicitSubroute: boolean;
  redirectTo: string | null;
} {
  const seg = pathname.split('/')[2];
  if (seg && seg in MOVED_TO_STUDIO) {
    return {
      section: 'overview',
      openDocs: false,
      explicitSubroute: true,
      redirectTo: MOVED_TO_STUDIO[seg],
    };
  }
  if (seg === 'analytics') {
    return { section: 'overview', openDocs: false, explicitSubroute: true, redirectTo: null };
  }
  if (seg === 'docs') {
    return { section: 'playground', openDocs: true, explicitSubroute: true, redirectTo: null };
  }
  if (seg && ALL_NAV_ITEMS.some((i) => i.id === seg)) {
    return {
      section: seg as ConsoleSectionId,
      openDocs: false,
      explicitSubroute: seg !== 'overview',
      redirectTo: null,
    };
  }
  return { section: 'overview', openDocs: false, explicitSubroute: false, redirectTo: null };
}

export function ConsoleShell() {
  const { user, activeOrg, onboarding, logout, navigate, refreshAuth, routePath } =
    useCustomerAuth();

  const initialRoute =
    typeof window !== 'undefined'
      ? resolveSectionFromPath(routePath || window.location.pathname)
      : {
          section: 'overview' as ConsoleSectionId,
          openDocs: false,
          explicitSubroute: false,
          redirectTo: null,
        };

  const [section, setSection] = useState<ConsoleSectionId>(initialRoute.section);
  const [openDocsFromAlias, setOpenDocsFromAlias] = useState<boolean>(initialRoute.openDocs);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(
    initialRoute.explicitSubroute
  );

  useEffect(() => {
    const resolved = resolveSectionFromPath(routePath);
    if (resolved.redirectTo) {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      navigate(`${resolved.redirectTo}${search}`);
      return;
    }
    setSection(resolved.section);
    setOpenDocsFromAlias(resolved.openDocs);
    if (resolved.explicitSubroute) {
      setOnboardingDismissed(true);
    }
  }, [routePath, navigate]);

  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [inspectedRequestId, setInspectedRequestId] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const tenantPlan = useTenantPlan();
  const activeGate = getNavQuotaGate(section, tenantPlan);

  const handleSwitchProduct = (mode: 'agents' | 'models') => {
    setMobileOpen(false);
    if (mode === 'models') {
      navigate('/studio');
    } else {
      navigate('/console');
    }
  };

  const handleResendVerification = async () => {
    setVerifyBusy(true);
    setVerifyNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean }>(
        '/api/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.alreadyVerified) {
        await refreshAuth();
        setVerifyNotice('Email address verified.');
      } else if (res.sent) {
        setVerifyNotice(
          'Verification email sent. Check your inbox and open the verification link.'
        );
      } else {
        setVerifyNotice(
          'Verification token generated, but outbound email delivery is not configured on this server.'
        );
      }
    } catch (err) {
      setVerifyNotice(
        err instanceof Error ? err.message : 'Unable to resend verification email.'
      );
    } finally {
      setVerifyBusy(false);
    }
  };

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(res.projects || []);
    } catch (err) {
      console.warn('[ConsoleShell] Failed to load projects:', err);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleSelectSection = (id: ConsoleSectionId) => {
    setSection(id);
    setOpenDocsFromAlias(false);
    setMobileOpen(false);
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', `/console/${id}`);
    }
  };

  const handleInspectRequest = (requestId: string | null) => {
    setInspectedRequestId(requestId);
    if (requestId && section !== 'requests') {
      handleSelectSection('requests');
    }
  };

  const showOnboarding = Boolean(onboarding && !onboarding.completed && !onboardingDismissed);

  const handleCompleteOnboarding = async () => {
    setOnboardingDismissed(true);
    await Promise.all([refreshAuth(), loadProjects()]);
    handleSelectSection('overview');
  };

  return (
    <div className="oz-marketing min-h-screen bg-oz-mist text-oz-ink flex flex-col lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-none focus:bg-oz-indigo focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-oz-white"
      >
        Skip to workspace content
      </a>

      {/* Desktop Sidebar with Grouped Navigation */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-oz-line lg:bg-oz-white lg:text-oz-ink">
        <div className="flex h-14 items-center justify-between border-b border-oz-line bg-oz-white px-5">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
        </div>

        <div className="border-b border-oz-line px-4 py-3">
          <div className="rounded-none border border-oz-line bg-oz-mist px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-oz-muted">
              <span>Agent Console</span>
              {activeOrg?.role && (
                <span className="rounded-none border border-oz-violet bg-oz-stone px-1.5 py-0.5 text-[10px] font-semibold text-oz-indigo">
                  {activeOrg.role}
                </span>
              )}
            </div>
            <div className="mt-1 truncate text-xs font-semibold text-oz-ink">
              {activeOrg?.name || 'OriginZero Workspace'}
            </div>
            {tenantPlan.planCode && (
              <div className="mt-1 font-mono text-[10px] text-oz-muted">
                Plan: <span className="font-semibold text-oz-ink">{tenantPlan.planCode}</span>
              </div>
            )}
          </div>
        </div>

        <nav aria-label="Console Navigation" className="flex-1 p-3 overflow-y-auto space-y-5">
          {NAV_GROUPS.map((group) => {
            const filteredItems = group.items.filter(
              (item) => !item.adminOnly || user?.role === 'admin'
            );
            if (filteredItems.length === 0) return null;

            return (
              <div key={group.category}>
                <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-oz-muted">
                  {group.category}
                </div>
                <div className="space-y-0.5">
                  {filteredItems.map((item) => {
                    const Icon = item.icon;
                    const active = !showOnboarding && section === item.id;
                    const gate = getNavQuotaGate(item.id, tenantPlan);
                    return (
                      <div key={item.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            setOnboardingDismissed(true);
                            handleSelectSection(item.id);
                          }}
                          className={cn(
                            'flex flex-1 min-w-0 min-h-[38px] items-center justify-between rounded-none border-l-4 px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                            active
                              ? 'border-l-oz-indigo bg-oz-stone text-oz-indigo'
                              : 'border-l-transparent text-oz-muted hover:bg-oz-mist hover:text-oz-ink'
                          )}
                        >
                          <div className="flex items-center gap-2.5 truncate">
                            <Icon
                              className={cn(
                                'size-3.5 shrink-0',
                                active ? 'text-oz-indigo' : 'text-oz-muted'
                              )}
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
                          </div>
                          {item.badge && (
                            <span
                              className={cn(
                                'font-mono text-[9px] font-bold px-1 rounded-none shrink-0 border',
                                active
                                  ? 'bg-oz-white text-oz-indigo border-oz-violet'
                                  : 'bg-oz-stone text-oz-indigo border-oz-violet'
                              )}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                        {gate && (
                          <button
                            type="button"
                            title={gate.reason}
                            onClick={() => {
                              setOnboardingDismissed(true);
                              handleSelectSection('billing');
                            }}
                            className="shrink-0 rounded-none border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            {gate.badge}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-oz-line p-4 space-y-3 bg-oz-white">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-oz-ink">
              {user?.name || 'Developer'}
            </div>
            <div className="truncate font-mono text-[11px] text-oz-muted">{user?.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full min-h-[38px] items-center justify-center gap-1.5 rounded-none border border-oz-ink bg-oz-white py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Console Navigation Drawer"
          className="fixed inset-0 z-50 flex lg:hidden bg-oz-ink/50 backdrop-blur-xs"
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col border-r border-oz-line bg-oz-white text-oz-ink">
            <div className="flex h-14 items-center justify-between border-b border-oz-line bg-oz-white px-5">
              <Logo
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  setMobileOpen(false);
                  navigate('/');
                }}
              />
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMobileOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-none text-oz-muted hover:text-oz-ink cursor-pointer"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <div className="border-b border-oz-line bg-oz-white px-4 py-2.5">
              <ProductSwitcher active="agents" onSelect={handleSwitchProduct} className="w-full justify-between [&>button]:flex-1 [&>button]:justify-center" />
            </div>
            <nav aria-label="Mobile Console Navigation" className="flex-1 p-3 overflow-y-auto space-y-4">
              {NAV_GROUPS.map((group) => {
                const filteredItems = group.items.filter(
                  (item) => !item.adminOnly || user?.role === 'admin'
                );
                if (filteredItems.length === 0) return null;

                return (
                  <div key={group.category}>
                    <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-oz-muted">
                      {group.category}
                    </div>
                    <div className="space-y-0.5">
                      {filteredItems.map((item) => {
                        const Icon = item.icon;
                        const active = !showOnboarding && section === item.id;
                        const gate = getNavQuotaGate(item.id, tenantPlan);
                        return (
                          <div key={item.id} className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-current={active ? 'page' : undefined}
                              onClick={() => {
                                setOnboardingDismissed(true);
                                handleSelectSection(item.id);
                              }}
                              className={cn(
                                'flex flex-1 min-w-0 min-h-[44px] items-center justify-between rounded-none border-l-4 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer',
                                active
                                  ? 'border-l-oz-indigo bg-oz-stone text-oz-indigo'
                                  : 'border-l-transparent text-oz-muted hover:bg-oz-mist hover:text-oz-ink'
                              )}
                            >
                              <div className="flex items-center gap-2.5 truncate">
                                <Icon
                                  className={cn(
                                    'size-4 shrink-0',
                                    active ? 'text-oz-indigo' : 'text-oz-muted'
                                  )}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{item.label}</span>
                              </div>
                              {item.badge && (
                                <span className="font-mono text-[9px] font-bold px-1 rounded-none bg-oz-stone text-oz-indigo border border-oz-violet shrink-0">
                                  {item.badge}
                                </span>
                              )}
                            </button>
                            {gate && (
                              <button
                                type="button"
                                title={gate.reason}
                                onClick={() => {
                                  setOnboardingDismissed(true);
                                  handleSelectSection('billing');
                                }}
                                className="shrink-0 rounded-none border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                              >
                                {gate.badge}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </nav>
            <div className="border-t border-oz-line p-4 bg-oz-white">
              <button
                type="button"
                onClick={() => void logout()}
                className="flex w-full min-h-[44px] items-center justify-center gap-1.5 rounded-none border border-oz-ink bg-oz-white py-2 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer"
              >
                <LogOut className="size-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-oz-line bg-oz-white px-4 sm:px-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-none border border-oz-ink bg-oz-white text-oz-ink lg:hidden cursor-pointer"
            >
              <Menu className="size-4" />
            </button>
            <span className="truncate font-mono text-xs text-oz-muted">
              <span className="hidden sm:inline">{activeOrg?.name || 'Workspace'} / </span>
              <span className="font-semibold text-oz-ink">
                {showOnboarding
                  ? 'Onboarding'
                  : ALL_NAV_ITEMS.find((i) => i.id === section)?.label}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ProductSwitcher
              active="agents"
              onSelect={handleSwitchProduct}
              className="hidden sm:inline-flex"
            />
            <select
              aria-label="Project Scope Filter"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="h-10 max-w-[150px] sm:max-w-[220px] truncate rounded-none border border-oz-line bg-oz-white px-3 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
            >
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.projectId} value={p.projectId}>
                  {p.name} ({p.environment})
                </option>
              ))}
            </select>
            {onboarding && !onboarding.completed && onboardingDismissed && (
              <button
                type="button"
                onClick={() => setOnboardingDismissed(false)}
                className="hidden sm:inline-flex min-h-[40px] items-center rounded-none border border-oz-indigo bg-oz-stone px-3.5 py-1 text-xs font-semibold text-oz-indigo hover:bg-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
              >
                Resume Setup
              </button>
            )}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 sm:p-8 outline-none bg-oz-mist">
          {user && !user.emailVerified && (
            <div
              role="status"
              className="mx-auto mb-6 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-none border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <Mail className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <div>
                  <span className="font-semibold">Email verification required:</span>{' '}
                  <span className="text-amber-900/80">
                    Verify <span className="font-mono font-semibold text-amber-950">{user.email}</span> to create projects, issue API keys, and manage workspace billing.
                  </span>
                  {verifyNotice && (
                    <div className="mt-1 font-mono text-[11px] font-medium text-amber-950">{verifyNotice}</div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleResendVerification()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none bg-oz-indigo px-4 py-1.5 text-xs font-semibold text-oz-white hover:bg-oz-indigo-hover disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {verifyBusy ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                  <span>Resend Verification Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshAuth()}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-4 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>Refresh Status</span>
                </button>
              </div>
            </div>
          )}

          {showOnboarding ? (
            <OnboardingFlow
              existingProjects={projects}
              onComplete={handleCompleteOnboarding}
              onDismissToDashboard={() => {
                setOnboardingDismissed(true);
                void Promise.all([refreshAuth(), loadProjects()]);
              }}
            />
          ) : (
            <div className="mx-auto max-w-6xl space-y-5">
              {activeGate && (
                <div
                  role="note"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <span>{activeGate.reason}</span>
                  <button
                    type="button"
                    onClick={() => handleSelectSection('billing')}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-none border border-amber-400 bg-oz-white px-3 py-1 font-semibold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer"
                  >
                    <span>Upgrade plan</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              <Suspense
                fallback={
                  <div className="flex flex-col items-center justify-center gap-3 py-20">
                    <div className="size-6 rounded-full border-2 border-oz-line border-t-oz-indigo animate-spin" />
                    <span className="font-mono text-xs text-oz-muted">Loading section...</span>
                  </div>
                }
              >
                <MountReveal key={section}>
                  {section === 'overview' && (
                    <OverviewSection
                      selectedProjectId={selectedProjectId}
                      onNavigateSection={handleSelectSection}
                      onSelectRequest={(reqId) => handleInspectRequest(reqId)}
                      onResumeOnboarding={() => setOnboardingDismissed(false)}
                    />
                  )}
                  {section === 'projects' && (
                    <ProjectsSection
                      projects={projects}
                      onRefreshProjects={loadProjects}
                      onSelectProjectScope={(projId, nextSec) => {
                        setSelectedProjectId(projId);
                        if (nextSec) handleSelectSection(nextSec);
                      }}
                    />
                  )}
                  {section === 'keys' && (
                    <ApiKeysSection projects={projects} selectedProjectId={selectedProjectId} />
                  )}
                  {section === 'playground' && (
                    <PlaygroundSection
                      key={openDocsFromAlias ? 'docs-open' : 'pg-default'}
                      projects={projects}
                      selectedProjectId={selectedProjectId}
                      initialShowDocs={openDocsFromAlias}
                    />
                  )}
                  {section === 'mcp' && (
                    <McpSection
                      projects={projects}
                      selectedProjectId={selectedProjectId}
                      onInspectRequest={handleInspectRequest}
                      onNavigateSection={handleSelectSection}
                    />
                  )}
                  {section === 'requests' && (
                    <RequestsSection
                      projects={projects}
                      selectedProjectId={selectedProjectId}
                      inspectedRequestId={inspectedRequestId}
                      onInspectRequest={setInspectedRequestId}
                    />
                  )}
                  {section === 'intelligence' && <IntelligenceSection />}
                  {section === 'watches' && <WatchStreamSection selectedProjectId={selectedProjectId} />}
                  {section === 'benchmarks' && <BenchmarksSection />}
                  {section === 'billing' && <BillingSection />}
                  {section === 'commercial-admin' && (
                    user?.role === 'admin' ? (
                      <CommercialAdminSection />
                    ) : (
                      <div className="rounded-none border border-red-300 bg-red-50 p-6 text-xs text-red-900">
                        Administrator privileges are required to view {PUBLIC_LABELS.adminBilling}.
                      </div>
                    )
                  )}
                  {section === 'platform-analytics' && (
                    user?.role === 'admin' ? (
                      <PlatformAnalyticsSection />
                    ) : (
                      <div className="rounded-none border border-red-300 bg-red-50 p-6 text-xs text-red-900">
                        Administrator privileges are required to view Platform Analytics.
                      </div>
                    )
                  )}
                  {section === 'integrations' && <IntegrationCommandCenterSection />}
                  {section === 'discovery' && <AiDiscoverySection />}
                  {section === 'settings' && <SettingsSection />}
                </MountReveal>
              </Suspense>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
