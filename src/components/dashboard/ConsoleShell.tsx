import {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Compass,
  CreditCard,
  FolderKanban,
  Key,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  Settings,
  X,
} from 'lucide-react';
import {Logo} from '@/src/components/shared/logo';
import {useCustomerAuth} from '@/src/contexts/CustomerAuthContext';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import {OnboardingFlow} from '@/src/components/onboarding/OnboardingFlow';
import {OverviewSection} from '@/src/components/dashboard/sections/OverviewSection';
import {ProjectsSection} from '@/src/components/dashboard/sections/ProjectsSection';
import {ApiKeysSection} from '@/src/components/dashboard/sections/ApiKeysSection';
import {RequestsSection} from '@/src/components/dashboard/sections/RequestsSection';
import {PlaygroundSection} from '@/src/components/dashboard/sections/PlaygroundSection';
import {IntelligenceSection} from '@/src/components/dashboard/sections/IntelligenceSection';
import {AnalyticsSection} from '@/src/components/dashboard/sections/AnalyticsSection';
import {DocsSection} from '@/src/components/dashboard/sections/DocsSection';
import {BillingSection} from '@/src/components/dashboard/sections/BillingSection';
import {SettingsSection} from '@/src/components/dashboard/sections/SettingsSection';
import type {ConsoleSectionId, ProjectSummary} from '@/src/components/dashboard/types';

const NAV_ITEMS: Array<{
  id: ConsoleSectionId;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'overview', label: 'Overview', icon: LayoutDashboard},
  {id: 'projects', label: 'Projects', icon: FolderKanban},
  {id: 'keys', label: 'API Keys', icon: Key},
  {id: 'requests', label: 'Requests', icon: Activity},
  {id: 'playground', label: 'Playground', icon: Play},
  {id: 'intelligence', label: 'Intelligence', icon: Compass},
  {id: 'analytics', label: 'Analytics', icon: BarChart3},
  {id: 'docs', label: 'Documentation', icon: BookOpen},
  {id: 'billing', label: 'Billing', icon: CreditCard},
  {id: 'settings', label: 'Settings', icon: Settings},
];

export function ConsoleShell() {
  const {user, activeOrg, onboarding, logout, navigate, refreshAuth, routePath} = useCustomerAuth();

  const [section, setSection] = useState<ConsoleSectionId>(() => {
    if (typeof window === 'undefined') return 'overview';
    const seg = window.location.pathname.split('/')[2] as ConsoleSectionId | undefined;
    return NAV_ITEMS.some((i) => i.id === seg) ? seg! : 'overview';
  });

  useEffect(() => {
    const seg = routePath.split('/')[2] as ConsoleSectionId | undefined;
    if (seg && NAV_ITEMS.some((i) => i.id === seg)) {
      setSection(seg);
    } else if (routePath === '/console' || routePath === '/console/') {
      setSection('overview');
    }
  }, [routePath]);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [inspectedRequestId, setInspectedRequestId] = useState<string | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiRequest<{projects: ProjectSummary[]}>('/api/projects');
      setProjects(res.projects || []);
    } catch {}
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleSelectSection = (id: ConsoleSectionId) => {
    setSection(id);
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

  const showOnboarding =
    Boolean(onboarding && !onboarding.completed && !onboardingDismissed);

  const handleCompleteOnboarding = async () => {
    setOnboardingDismissed(true);
    await Promise.all([refreshAuth(), loadProjects()]);
    handleSelectSection('overview');
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-[#EAEAEA] lg:bg-[#FFFFFF]">
        <div className="flex h-16 items-center justify-between border-b border-[#EAEAEA] px-5">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
        </div>

        <div className="border-b border-[#EAEAEA] px-4 py-3">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#6B7280]">
            Workspace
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
                  'flex w-full items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer',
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
            <div className="truncate font-mono text-[11px] text-[#6B7280]">
              {user?.email}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-2 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            <LogOut className="size-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden bg-[#111111]/25">
          <div className="flex h-full w-64 flex-col border-r border-[#EAEAEA] bg-[#FFFFFF]">
            <div className="flex h-16 items-center justify-between border-b border-[#EAEAEA] px-5">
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
                className="p-1 text-[#6B7280] hover:text-[#111111]"
              >
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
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
                      'flex w-full items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer',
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
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#EAEAEA] py-2 text-xs font-medium text-[#111111]"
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
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#EAEAEA] bg-[#FFFFFF]/95 px-4 sm:px-8 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-[#EAEAEA] p-1.5 text-[#111111] lg:hidden"
            >
              <Menu className="size-4" />
            </button>
            <span className="font-mono text-xs text-[#6B7280]">
              {activeOrg?.name || 'Workspace'} /{' '}
              <span className="font-semibold text-[#111111]">
                {showOnboarding
                  ? 'Onboarding'
                  : NAV_ITEMS.find((i) => i.id === section)?.label}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <select
              aria-label="Project Scope Filter"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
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
                className="hidden sm:inline-flex rounded-full border border-[#111111] px-3 py-1 text-xs font-medium text-[#111111] cursor-pointer"
              >
                Resume Setup
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8">
          {showOnboarding ? (
            <OnboardingFlow
              existingProjects={projects}
              onComplete={handleCompleteOnboarding}
              onDismissToDashboard={() => setOnboardingDismissed(true)}
            />
          ) : (
            <div className="mx-auto max-w-6xl">
              {section === 'overview' && (
                <OverviewSection
                  selectedProjectId={selectedProjectId}
                  onNavigateSection={handleSelectSection}
                  onSelectRequest={(reqId) => handleInspectRequest(reqId)}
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
                <ApiKeysSection
                  projects={projects}
                  selectedProjectId={selectedProjectId}
                />
              )}
              {section === 'requests' && (
                <RequestsSection
                  selectedProjectId={selectedProjectId}
                  inspectedRequestId={inspectedRequestId}
                  onInspectRequest={setInspectedRequestId}
                />
              )}
              {section === 'playground' && (
                <PlaygroundSection
                  projects={projects}
                  selectedProjectId={selectedProjectId}
                />
              )}
              {section === 'intelligence' && <IntelligenceSection />}
              {section === 'analytics' && (
                <AnalyticsSection selectedProjectId={selectedProjectId} />
              )}
              {section === 'docs' && <DocsSection />}
              {section === 'billing' && <BillingSection />}
              {section === 'settings' && <SettingsSection />}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
