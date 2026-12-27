import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  BarChart2,
  BarChart3,
  Bot,
  CheckCircle2,
  Compass,
  CreditCard,
  Cpu,
  FolderKanban,
  FolderLock,
  Gauge,
  GitBranch,
  Globe,
  GraduationCap,
  History,
  Key,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Network,
  Play,
  Plug,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import { OnboardingFlow } from '@/src/components/onboarding/OnboardingFlow';
import type { ConsoleSectionId, ProjectSummary } from '@/src/components/dashboard/types';

const OverviewSection = lazy(() => import('@/src/components/dashboard/sections/OverviewSection').then(m => ({ default: m.OverviewSection })));
const ModelIntelligenceOverviewSection = lazy(() => import('@/src/components/dashboard/sections/ModelIntelligenceOverviewSection').then(m => ({ default: m.ModelIntelligenceOverviewSection })));
const ProjectsSection = lazy(() => import('@/src/components/dashboard/sections/ProjectsSection').then(m => ({ default: m.ProjectsSection })));
const ApiKeysSection = lazy(() => import('@/src/components/dashboard/sections/ApiKeysSection').then(m => ({ default: m.ApiKeysSection })));
const PlaygroundSection = lazy(() => import('@/src/components/dashboard/sections/PlaygroundSection').then(m => ({ default: m.PlaygroundSection })));
const McpSection = lazy(() => import('@/src/components/dashboard/sections/McpSection').then(m => ({ default: m.McpSection })));
const RequestsSection = lazy(() => import('@/src/components/dashboard/sections/RequestsSection').then(m => ({ default: m.RequestsSection })));
const IntelligenceSection = lazy(() => import('@/src/components/dashboard/sections/IntelligenceSection').then(m => ({ default: m.IntelligenceSection })));
const TemporalIntelligenceSection = lazy(() => import('@/src/components/dashboard/sections/TemporalIntelligenceSection').then(m => ({ default: m.TemporalIntelligenceSection })));
const RawVaultSection = lazy(() => import('@/src/components/dashboard/sections/RawVaultSection').then(m => ({ default: m.RawVaultSection })));
const KnowledgeSpacesSection = lazy(() => import('@/src/components/dashboard/sections/KnowledgeSpacesSection').then(m => ({ default: m.KnowledgeSpacesSection })));
const RetrievalLabSection = lazy(() => import('@/src/components/dashboard/sections/RetrievalLabSection').then(m => ({ default: m.RetrievalLabSection })));
const ModelsSection = lazy(() => import('@/src/components/dashboard/sections/ModelsSection').then(m => ({ default: m.ModelsSection })));
const AiWorkspaceSection = lazy(() => import('@/src/components/dashboard/sections/AiWorkspaceSection').then(m => ({ default: m.AiWorkspaceSection })));
const ConnectorsSection = lazy(() => import('@/src/components/dashboard/sections/ConnectorsSection').then(m => ({ default: m.ConnectorsSection })));
const TrainingStudioSection = lazy(() => import('@/src/components/dashboard/sections/TrainingStudioSection').then(m => ({ default: m.TrainingStudioSection })));
const ModelEvaluationSection = lazy(() => import('@/src/components/dashboard/sections/ModelEvaluationSection').then(m => ({ default: m.ModelEvaluationSection })));
const ModelOpsSection = lazy(() => import('@/src/components/dashboard/sections/ModelOpsSection').then(m => ({ default: m.ModelOpsSection })));
const BenchmarksSection = lazy(() => import('@/src/components/dashboard/sections/BenchmarksSection').then(m => ({ default: m.BenchmarksSection })));
const BillingSection = lazy(() => import('@/src/components/dashboard/sections/BillingSection').then(m => ({ default: m.BillingSection })));
const CommercialAdminSection = lazy(() => import('@/src/components/dashboard/sections/CommercialAdminSection').then(m => ({ default: m.CommercialAdminSection })));
const SettingsSection = lazy(() => import('@/src/components/dashboard/sections/SettingsSection').then(m => ({ default: m.SettingsSection })));
const IntegrationCommandCenterSection = lazy(() => import('@/src/components/dashboard/sections/IntegrationCommandCenterSection').then(m => ({ default: m.IntegrationCommandCenterSection })));
const AiDiscoverySection = lazy(() => import('@/src/components/dashboard/sections/AiDiscoverySection').then(m => ({ default: m.AiDiscoverySection })));
const GieOntologySection = lazy(() => import('@/src/components/dashboard/sections/GieOntologySection').then(m => ({ default: m.GieOntologySection })));
const GieEntitiesSection = lazy(() => import('@/src/components/dashboard/sections/GieEntitiesSection').then(m => ({ default: m.GieEntitiesSection })));
const GieGraphSection = lazy(() => import('@/src/components/dashboard/sections/GieGraphSection').then(m => ({ default: m.GieGraphSection })));
const GieVerificationSection = lazy(() => import('@/src/components/dashboard/sections/GieVerificationSection').then(m => ({ default: m.GieVerificationSection })));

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
    category: 'AI Model Intelligence',
    items: [
      { id: 'model-intelligence', label: 'Model Intelligence Hub', icon: Sparkles, badge: 'Core' },
      { id: 'connectors', label: 'Universal Connectors', icon: Plug },
      { id: 'vault', label: 'Raw Vault Storage', icon: Archive },
      { id: 'spaces', label: 'Knowledge Spaces', icon: FolderLock },
      { id: 'retrieval', label: 'Hybrid Retrieval Lab', icon: Search },
      { id: 'models', label: 'Connected AI Models', icon: Cpu },
      { id: 'workspace', label: 'Grounded AI Workspace', icon: MessageSquare },
      { id: 'training', label: 'Training Studio', icon: GraduationCap },
      { id: 'evaluation', label: 'Model Evaluation Suite', icon: BarChart2 },
      { id: 'modelops', label: 'Continuous ModelOps', icon: Gauge },
    ],
  },
  {
    category: 'Web Intelligence',
    items: [
      { id: 'playground', label: 'Playground', icon: Play },
      { id: 'requests', label: 'Traced Requests', icon: Activity },
      { id: 'intelligence', label: 'Host Profiles', icon: Compass },
      { id: 'benchmarks', label: 'Layer Benchmarks', icon: BarChart3 },
    ],
  },
  {
    category: 'Temporal Intelligence',
    items: [
      { id: 'temporal', label: 'Snapshots & Diffs', icon: History },
    ],
  },
  {
    category: 'Global Intelligence',
    items: [
      { id: 'gie-ontology', label: 'Ontology', icon: Network, badge: 'Beta' },
      { id: 'gie-entities', label: 'Entity Resolution', icon: Users, badge: 'Beta' },
      { id: 'gie-graph', label: 'Knowledge Graph', icon: GitBranch, badge: 'Beta' },
      { id: 'gie-verification', label: 'Verification', icon: CheckCircle2, badge: 'Beta' },
    ],
  },
  {
    category: 'Developers & Protocol',
    items: [
      { id: 'keys', label: 'API Keys', icon: Key },
      { id: 'mcp', label: 'MCP Protocol Server', icon: Bot },
      { id: 'integrations', label: 'Command Center', icon: Cpu },
      { id: 'discovery', label: 'AI Discovery', icon: Globe },
    ],
  },
  {
    category: 'Operations & Billing',
    items: [
      { id: 'billing', label: 'Usage & Billing', icon: CreditCard },
      { id: 'commercial-admin', label: 'Commercial Admin', icon: ShieldCheck, adminOnly: true },
      { id: 'settings', label: 'Workspace Settings', icon: Settings },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function resolveSectionFromPath(pathname: string): {
  section: ConsoleSectionId;
  openDocs: boolean;
  explicitSubroute: boolean;
} {
  const seg = pathname.split('/')[2];
  if (seg === 'analytics') return { section: 'overview', openDocs: false, explicitSubroute: true };
  if (seg === 'docs') return { section: 'playground', openDocs: true, explicitSubroute: true };
  if (seg && ALL_NAV_ITEMS.some((i) => i.id === seg)) {
    return {
      section: seg as ConsoleSectionId,
      openDocs: false,
      explicitSubroute: seg !== 'overview',
    };
  }
  return { section: 'overview', openDocs: false, explicitSubroute: false };
}

export function ConsoleShell() {
  const { user, activeOrg, onboarding, logout, navigate, refreshAuth, routePath } =
    useCustomerAuth();

  const initialRoute =
    typeof window !== 'undefined'
      ? resolveSectionFromPath(window.location.pathname)
      : { section: 'overview' as ConsoleSectionId, openDocs: false, explicitSubroute: false };

  const [section, setSection] = useState<ConsoleSectionId>(initialRoute.section);
  const [openDocsFromAlias, setOpenDocsFromAlias] = useState<boolean>(initialRoute.openDocs);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(
    initialRoute.explicitSubroute
  );

  useEffect(() => {
    const resolved = resolveSectionFromPath(routePath);
    setSection(resolved.section);
    setOpenDocsFromAlias(resolved.openDocs);
    if (resolved.explicitSubroute) {
      setOnboardingDismissed(true);
    }
  }, [routePath]);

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
    } catch {}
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
    <div className="min-h-screen bg-white text-foreground flex flex-col lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-primary-foreground focus:shadow-card"
      >
        Skip to workspace content
      </a>

      {/* Desktop Sidebar with Grouped Navigation */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-border lg:bg-[#F8FAFC] lg:text-foreground">
        <div className="flex h-14 items-center justify-between border-b border-border bg-white px-5">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
        </div>

        <div className="border-b border-border px-4 py-3">
          <div className="rounded-lg border border-border bg-white px-3 py-2.5 shadow-subtle">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <span>Workspace</span>
              {activeOrg?.role && (
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-accent">
                  {activeOrg.role}
                </span>
              )}
            </div>
            <div className="mt-1 truncate text-xs font-semibold text-foreground">
              {activeOrg?.name || 'OriginZero Workspace'}
            </div>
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
                <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground/80">
                  {group.category}
                </div>
                <div className="space-y-0.5">
                  {filteredItems.map((item) => {
                    const Icon = item.icon;
                    const active = !showOnboarding && section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          setOnboardingDismissed(true);
                          handleSelectSection(item.id);
                        }}
                        className={cn(
                          'flex w-full min-h-[36px] items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                          active
                            ? 'bg-primary text-primary-foreground shadow-subtle'
                            : 'text-muted-foreground hover:bg-white hover:text-foreground'
                        )}
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <Icon
                            className={cn(
                              'size-3.5 shrink-0',
                              active ? 'text-white' : 'text-muted-foreground'
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.label}</span>
                        </div>
                        {item.badge && (
                          <span
                            className={cn(
                              'font-mono text-[9px] font-bold px-1 rounded',
                              active ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-600'
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-border p-4 space-y-3 bg-white">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-foreground">
              {user?.name || 'Developer'}
            </div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">{user?.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-border bg-white py-1.5 text-xs font-medium text-foreground hover:bg-secondary transition-colors cursor-pointer"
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
          className="fixed inset-0 z-50 flex lg:hidden bg-[#090D16]/45 backdrop-blur-xs"
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col border-r border-border bg-[#F8FAFC] text-foreground shadow-float">
            <div className="flex h-14 items-center justify-between border-b border-border bg-white px-5">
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
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Mobile Console Navigation" className="flex-1 p-3 overflow-y-auto space-y-4">
              {NAV_GROUPS.map((group) => {
                const filteredItems = group.items.filter(
                  (item) => !item.adminOnly || user?.role === 'admin'
                );
                if (filteredItems.length === 0) return null;

                return (
                  <div key={group.category}>
                    <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-muted-foreground/80">
                      {group.category}
                    </div>
                    <div className="space-y-0.5">
                      {filteredItems.map((item) => {
                        const Icon = item.icon;
                        const active = !showOnboarding && section === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => {
                              setOnboardingDismissed(true);
                              handleSelectSection(item.id);
                            }}
                            className={cn(
                              'flex w-full min-h-[40px] items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                              active
                                ? 'bg-primary text-primary-foreground shadow-subtle'
                                : 'text-muted-foreground hover:bg-white hover:text-foreground'
                            )}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              <Icon
                                className={cn(
                                  'size-4 shrink-0',
                                  active ? 'text-white' : 'text-muted-foreground'
                                )}
                                aria-hidden="true"
                              />
                              <span className="truncate">{item.label}</span>
                            </div>
                            {item.badge && (
                              <span className="font-mono text-[9px] font-bold px-1 rounded bg-blue-50 text-blue-600">
                                {item.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </nav>
            <div className="border-t border-border p-4 bg-white">
              <button
                type="button"
                onClick={() => void logout()}
                className="flex w-full min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border bg-white py-2 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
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
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/92 px-4 sm:px-8 backdrop-blur-xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-card text-foreground lg:hidden cursor-pointer"
            >
              <Menu className="size-4" />
            </button>
            <span className="truncate font-mono text-xs text-muted-foreground">
              <span className="hidden sm:inline">{activeOrg?.name || 'Workspace'} / </span>
              <span className="font-semibold text-foreground">
                {showOnboarding
                  ? 'Onboarding'
                  : ALL_NAV_ITEMS.find((i) => i.id === section)?.label}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Project Scope Filter"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="h-9 max-w-[150px] sm:max-w-[220px] truncate rounded-lg border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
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
                className="hidden sm:inline-flex min-h-[36px] items-center rounded-lg border border-brand-accent/40 bg-indigo-50/70 px-3 py-1 text-xs font-medium text-brand-accent hover:bg-brand-accent hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                Resume Setup
              </button>
            )}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 sm:p-8 outline-none">
          {user && !user.emailVerified && (
            <div
              role="status"
              className="mx-auto mb-6 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/85 px-5 py-3.5 text-xs text-amber-950"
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
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {verifyBusy ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                  <span>Resend Verification Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshAuth()}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-amber-300 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:border-amber-500 cursor-pointer whitespace-nowrap"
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
            <div className="mx-auto max-w-6xl">
              <Suspense
                fallback={
                  <div className="flex flex-col items-center justify-center gap-3 py-20">
                    <div className="size-6 rounded-full border-2 border-border border-t-brand-accent animate-spin" />
                    <span className="font-mono text-xs text-muted-foreground">Loading section...</span>
                  </div>
                }
              >
                {section === 'overview' && (
                  <OverviewSection
                    selectedProjectId={selectedProjectId}
                    onNavigateSection={handleSelectSection}
                    onSelectRequest={(reqId) => handleInspectRequest(reqId)}
                    onResumeOnboarding={() => setOnboardingDismissed(false)}
                  />
                )}
                {section === 'model-intelligence' && (
                  <ModelIntelligenceOverviewSection
                    onNavigateSection={handleSelectSection}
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
                {section === 'temporal' && (
                  <TemporalIntelligenceSection selectedProjectId={selectedProjectId} />
                )}
                {section === 'vault' && (
                  <RawVaultSection selectedProjectId={selectedProjectId} />
                )}
                {section === 'spaces' && (
                  <KnowledgeSpacesSection selectedProjectId={selectedProjectId} />
                )}
                {section === 'retrieval' && (
                  <RetrievalLabSection selectedProjectId={selectedProjectId} />
                )}
                {section === 'models' && <ModelsSection />}
                {section === 'workspace' && <AiWorkspaceSection />}
                {section === 'connectors' && <ConnectorsSection />}
                {section === 'training' && <TrainingStudioSection />}
                {section === 'evaluation' && <ModelEvaluationSection />}
                {section === 'modelops' && <ModelOpsSection selectedProjectId={selectedProjectId} />}
                {section === 'benchmarks' && <BenchmarksSection />}
                {section === 'billing' && <BillingSection />}
                {section === 'commercial-admin' && (
                  user?.role === 'admin' ? (
                    <CommercialAdminSection />
                  ) : (
                    <div className="rounded-xl border border-red-200 bg-red-50/80 p-6 text-xs text-red-900">
                      Administrator privileges are required to view the Commercial Admin Console.
                    </div>
                  )
                )}
                {section === 'integrations' && <IntegrationCommandCenterSection />}
                {section === 'discovery' && <AiDiscoverySection />}
                {section === 'gie-ontology' && <GieOntologySection />}
                {section === 'gie-entities' && <GieEntitiesSection />}
                {section === 'gie-graph' && <GieGraphSection />}
                {section === 'gie-verification' && <GieVerificationSection />}
                {section === 'settings' && <SettingsSection />}
              </Suspense>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
