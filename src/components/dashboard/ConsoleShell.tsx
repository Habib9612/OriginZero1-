import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Compass,
  CreditCard,
  FolderKanban,
  Key,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Play,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import { OnboardingFlow } from '@/src/components/onboarding/OnboardingFlow';
import type { ConsoleSectionId, ProjectSummary } from '@/src/components/dashboard/types';

const OverviewSection = lazy(() => import('@/src/components/dashboard/sections/OverviewSection').then(m => ({ default: m.OverviewSection })));
const ProjectsSection = lazy(() => import('@/src/components/dashboard/sections/ProjectsSection').then(m => ({ default: m.ProjectsSection })));
const ApiKeysSection = lazy(() => import('@/src/components/dashboard/sections/ApiKeysSection').then(m => ({ default: m.ApiKeysSection })));
const PlaygroundSection = lazy(() => import('@/src/components/dashboard/sections/PlaygroundSection').then(m => ({ default: m.PlaygroundSection })));
const McpSection = lazy(() => import('@/src/components/dashboard/sections/McpSection').then(m => ({ default: m.McpSection })));
const RequestsSection = lazy(() => import('@/src/components/dashboard/sections/RequestsSection').then(m => ({ default: m.RequestsSection })));
const IntelligenceSection = lazy(() => import('@/src/components/dashboard/sections/IntelligenceSection').then(m => ({ default: m.IntelligenceSection })));
const BenchmarksSection = lazy(() => import('@/src/components/dashboard/sections/BenchmarksSection').then(m => ({ default: m.BenchmarksSection })));
const BillingSection = lazy(() => import('@/src/components/dashboard/sections/BillingSection').then(m => ({ default: m.BillingSection })));
const SettingsSection = lazy(() => import('@/src/components/dashboard/sections/SettingsSection').then(m => ({ default: m.SettingsSection })));

const NAV_ITEMS: Array<{
  id: ConsoleSectionId;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'keys', label: 'API Keys', icon: Key },
  { id: 'playground', label: 'Playground', icon: Play },
  { id: 'mcp', label: 'MCP Server', icon: Bot },
  { id: 'requests', label: 'Requests', icon: Activity },
  { id: 'intelligence', label: 'Intelligence', icon: Compass },
  { id: 'benchmarks', label: 'Benchmarks', icon: BarChart3 },
  { id: 'billing', label: 'Usage & Billing', icon: CreditCard },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function resolveSectionFromPath(pathname: string): {
  section: ConsoleSectionId;
  openDocs: boolean;
  explicitSubroute: boolean;
} {
  const seg = pathname.split('/')[2];
  if (seg === 'analytics') return { section: 'overview', openDocs: false, explicitSubroute: true };
  if (seg === 'docs') return { section: 'playground', openDocs: true, explicitSubroute: true };
  if (seg && NAV_ITEMS.some((i) => i.id === seg)) {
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
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-[#EAEAEA] lg:bg-[#FFFFFF]">
        <div className="flex h-14 items-center justify-between border-b border-[#EAEAEA] px-5">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
        </div>

        <div className="border-b border-[#EAEAEA] px-4 py-3">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">
            <span>Workspace</span>
            {activeOrg?.role && <span>{activeOrg.role}</span>}
          </div>
          <div className="mt-0.5 truncate text-xs font-semibold text-[#111111]">
            {activeOrg?.name || 'OriginZero Workspace'}
          </div>
        </div>

        <nav aria-label="Console Navigation" className="flex-1 space-y-1 p-3 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = !showOnboarding && section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setOnboardingDismissed(true);
                  handleSelectSection(item.id);
                }}
                className={cn(
                  'flex w-full min-h-[40px] items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                  active
                    ? 'bg-[#111111] text-[#FFFFFF]'
                    : 'text-[#6B7280] hover:bg-[#F7F7F7] hover:text-[#111111]'
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#EAEAEA] p-4 space-y-3">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[#111111]">
              {user?.name || 'Developer'}
            </div>
            <div className="truncate font-mono text-[11px] text-[#6B7280]">{user?.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-2 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden bg-[#111111]/25">
          <div className="flex h-full w-72 max-w-[85vw] flex-col border-r border-[#EAEAEA] bg-[#FFFFFF]">
            <div className="flex h-14 items-center justify-between border-b border-[#EAEAEA] px-5">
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
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#6B7280] hover:text-[#111111] cursor-pointer"
              >
                <X className="size-5" />
              </button>
            </div>
            <nav aria-label="Mobile Console Navigation" className="flex-1 space-y-1 p-3 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = !showOnboarding && section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOnboardingDismissed(true);
                      handleSelectSection(item.id);
                    }}
                    className={cn(
                      'flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium cursor-pointer',
                      active
                        ? 'bg-[#111111] text-[#FFFFFF]'
                        : 'text-[#6B7280] hover:bg-[#F7F7F7] hover:text-[#111111]'
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-[#EAEAEA] p-4">
              <button
                type="button"
                onClick={() => void logout()}
                className="flex w-full min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#EAEAEA] py-2 text-xs font-medium text-[#111111] cursor-pointer"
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
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[#EAEAEA] bg-[#FFFFFF]/95 px-4 sm:px-8 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[#EAEAEA] text-[#111111] lg:hidden cursor-pointer"
            >
              <Menu className="size-4" />
            </button>
            <span className="truncate font-mono text-xs text-[#6B7280]">
              <span className="hidden sm:inline">{activeOrg?.name || 'Workspace'} / </span>
              <span className="font-semibold text-[#111111]">
                {showOnboarding
                  ? 'Onboarding'
                  : NAV_ITEMS.find((i) => i.id === section)?.label}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Project Scope Filter"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="h-9 max-w-[150px] sm:max-w-[220px] truncate rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-2.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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
                className="hidden sm:inline-flex min-h-[36px] items-center rounded-full border border-[#111111] px-3 py-1 text-xs font-medium text-[#111111] hover:bg-[#111111] hover:text-[#FFFFFF] cursor-pointer"
              >
                Resume Setup
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8">
          {user && !user.emailVerified && (
            <div
              role="status"
              className="mx-auto mb-6 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#111111]/20 bg-[#F7F7F7] px-5 py-3.5 text-xs text-[#111111]"
            >
              <div className="flex items-start gap-2.5">
                <Mail className="mt-0.5 size-4 shrink-0 text-[#111111]" />
                <div>
                  <span className="font-semibold">Email verification required:</span>{' '}
                  <span className="text-[#6B7280]">
                    Verify <span className="font-mono text-[#111111]">{user.email}</span> to create projects, issue API keys, and manage workspace billing.
                  </span>
                  {verifyNotice && (
                    <div className="mt-1 font-mono text-[11px] text-[#111111]">{verifyNotice}</div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleResendVerification()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#111111] bg-[#111111] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#111111]/90 disabled:opacity-50 cursor-pointer"
                >
                  {verifyBusy ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                  <span>Resend Verification Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshAuth()}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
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
              <Suspense fallback={<div className="py-16 text-center font-mono text-xs text-[#6B7280]">Loading section...</div>}>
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
                {section === 'benchmarks' && <BenchmarksSection />}
                {section === 'billing' && <BillingSection />}
                {section === 'settings' && <SettingsSection />}
              </Suspense>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
