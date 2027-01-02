import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  BarChart2,
  CheckCircle2,
  Cpu,
  CreditCard,
  FolderLock,
  Gauge,
  GitBranch,
  GraduationCap,
  History,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Network,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { ProductSwitcher } from '@/src/components/shared/ProductSwitcher';
import { getNavQuotaGate, useTenantPlan } from '@/src/components/shared/planGating';
import { MOVED_TO_CONSOLE } from '@/src/components/shared/productRouting';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import { MountReveal } from '@/src/components/shared/page';
import { PUBLIC_LABELS } from '@/src/data/glossary';
import type { ConsoleSectionId, ProjectSummary } from '@/src/components/dashboard/types';

const ModelIntelligenceOverviewSection = lazy(() =>
  import('@/src/components/dashboard/sections/ModelIntelligenceOverviewSection').then((m) => ({
    default: m.ModelIntelligenceOverviewSection,
  }))
);
const ConnectorsSection = lazy(() =>
  import('@/src/components/dashboard/sections/ConnectorsSection').then((m) => ({
    default: m.ConnectorsSection,
  }))
);
const RawVaultSection = lazy(() =>
  import('@/src/components/dashboard/sections/RawVaultSection').then((m) => ({
    default: m.RawVaultSection,
  }))
);
const KnowledgeSpacesSection = lazy(() =>
  import('@/src/components/dashboard/sections/KnowledgeSpacesSection').then((m) => ({
    default: m.KnowledgeSpacesSection,
  }))
);
const RetrievalLabSection = lazy(() =>
  import('@/src/components/dashboard/sections/RetrievalLabSection').then((m) => ({
    default: m.RetrievalLabSection,
  }))
);
const ModelsSection = lazy(() =>
  import('@/src/components/dashboard/sections/ModelsSection').then((m) => ({
    default: m.ModelsSection,
  }))
);
const AiWorkspaceSection = lazy(() =>
  import('@/src/components/dashboard/sections/AiWorkspaceSection').then((m) => ({
    default: m.AiWorkspaceSection,
  }))
);
const TrainingStudioSection = lazy(() =>
  import('@/src/components/dashboard/sections/TrainingStudioSection').then((m) => ({
    default: m.TrainingStudioSection,
  }))
);
const ModelEvaluationSection = lazy(() =>
  import('@/src/components/dashboard/sections/ModelEvaluationSection').then((m) => ({
    default: m.ModelEvaluationSection,
  }))
);
const ModelOpsSection = lazy(() =>
  import('@/src/components/dashboard/sections/ModelOpsSection').then((m) => ({
    default: m.ModelOpsSection,
  }))
);
const TemporalIntelligenceSection = lazy(() =>
  import('@/src/components/dashboard/sections/TemporalIntelligenceSection').then((m) => ({
    default: m.TemporalIntelligenceSection,
  }))
);
const GieOntologySection = lazy(() =>
  import('@/src/components/dashboard/sections/GieOntologySection').then((m) => ({
    default: m.GieOntologySection,
  }))
);
const GieEntitiesSection = lazy(() =>
  import('@/src/components/dashboard/sections/GieEntitiesSection').then((m) => ({
    default: m.GieEntitiesSection,
  }))
);
const GieGraphSection = lazy(() =>
  import('@/src/components/dashboard/sections/GieGraphSection').then((m) => ({
    default: m.GieGraphSection,
  }))
);
const GieVerificationSection = lazy(() =>
  import('@/src/components/dashboard/sections/GieVerificationSection').then((m) => ({
    default: m.GieVerificationSection,
  }))
);
const GieAcquisitionSection = lazy(() =>
  import('@/src/components/dashboard/sections/GieAcquisitionSection').then((m) => ({
    default: m.GieAcquisitionSection,
  }))
);
const BillingSection = lazy(() =>
  import('@/src/components/dashboard/sections/BillingSection').then((m) => ({
    default: m.BillingSection,
  }))
);
const SettingsSection = lazy(() =>
  import('@/src/components/dashboard/sections/SettingsSection').then((m) => ({
    default: m.SettingsSection,
  }))
);

export type StudioSectionId =
  | 'model-intelligence'
  | 'connectors'
  | 'vault'
  | 'spaces'
  | 'retrieval'
  | 'models'
  | 'workspace'
  | 'training'
  | 'evaluation'
  | 'modelops'
  | 'temporal'
  | 'gie-ontology'
  | 'gie-entities'
  | 'gie-graph'
  | 'gie-verification'
  | 'gie-acquisition'
  | 'billing'
  | 'settings';

interface StudioNavGroupDef {
  category: string;
  items: Array<{
    id: StudioSectionId;
    label: string;
    icon: typeof Sparkles;
    badge?: string;
  }>;
}

export const STUDIO_NAV_GROUPS: StudioNavGroupDef[] = [
  {
    category: PUBLIC_LABELS.groupDataAndModels,
    items: [
      { id: 'model-intelligence', label: PUBLIC_LABELS.modelOverview, icon: Sparkles, badge: 'Core' },
      { id: 'connectors', label: PUBLIC_LABELS.connectors, icon: Plug },
      { id: 'vault', label: PUBLIC_LABELS.vault, icon: Archive },
      { id: 'spaces', label: PUBLIC_LABELS.spaces, icon: FolderLock },
      { id: 'retrieval', label: PUBLIC_LABELS.retrieval, icon: Search },
    ],
  },
  {
    category: 'Models & training',
    items: [
      { id: 'models', label: PUBLIC_LABELS.models, icon: Cpu },
      { id: 'workspace', label: PUBLIC_LABELS.workspace, icon: MessageSquare },
      { id: 'training', label: PUBLIC_LABELS.training, icon: GraduationCap },
      { id: 'evaluation', label: PUBLIC_LABELS.evaluation, icon: BarChart2 },
      { id: 'modelops', label: PUBLIC_LABELS.modelops, icon: Gauge },
    ],
  },
  {
    category: 'History & verification',
    items: [
      { id: 'temporal', label: PUBLIC_LABELS.temporal, icon: History },
      { id: 'gie-ontology', label: 'Data model', icon: Network, badge: 'Beta' },
      { id: 'gie-entities', label: 'Entity matching', icon: Users, badge: 'Beta' },
      { id: 'gie-graph', label: 'Knowledge graph', icon: GitBranch, badge: 'Beta' },
      { id: 'gie-verification', label: 'Fact checking', icon: CheckCircle2, badge: 'Beta' },
      { id: 'gie-acquisition', label: 'Signals & Acquisition', icon: Radio, badge: 'Beta' },
    ],
  },
  {
    category: 'Operations & Billing',
    items: [
      { id: 'billing', label: 'Billing', icon: CreditCard },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ALL_STUDIO_NAV_ITEMS = STUDIO_NAV_GROUPS.flatMap((g) => g.items);

function resolveStudioSectionFromPath(pathname: string): {
  section: StudioSectionId;
  redirectTo: string | null;
} {
  const seg = pathname.split('/')[2];
  if (seg && seg in MOVED_TO_CONSOLE) {
    return {
      section: 'model-intelligence',
      redirectTo: MOVED_TO_CONSOLE[seg],
    };
  }
  if (seg && ALL_STUDIO_NAV_ITEMS.some((item) => item.id === seg)) {
    return { section: seg as StudioSectionId, redirectTo: null };
  }
  return { section: 'model-intelligence', redirectTo: null };
}

function StudioBrandMark({ onClick }: { onClick: () => void }) {
  return (
    <a
      href="/"
      onClick={(e) => {
        e.preventDefault();
        onClick();
      }}
      aria-label="OriginZero Model Studio Home"
      className="group inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oz-indigo rounded-none py-1 px-1.5 -ml-1.5"
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-none bg-oz-ink text-oz-lime transition-transform duration-200 group-hover:scale-[1.03]">
        <Sparkles className="size-4" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="flex items-baseline tracking-[-0.03em] font-semibold text-[15px] leading-none text-oz-ink">
          <span>Origin</span>
          <span className="text-oz-indigo">Zero</span>
        </div>
        <div className="mt-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-oz-indigo">
          Model Studio
        </div>
      </div>
    </a>
  );
}

export function StudioShell() {
  const { user, activeOrg, logout, navigate, refreshAuth, routePath } = useCustomerAuth();

  const initialRoute =
    typeof window !== 'undefined'
      ? resolveStudioSectionFromPath(routePath || window.location.pathname)
      : { section: 'model-intelligence' as StudioSectionId, redirectTo: null };

  const [section, setSection] = useState<StudioSectionId>(initialRoute.section);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const tenantPlan = useTenantPlan();
  const activeGate = getNavQuotaGate(section, tenantPlan);

  useEffect(() => {
    const resolved = resolveStudioSectionFromPath(routePath);
    if (resolved.redirectTo) {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      navigate(`${resolved.redirectTo}${search}`);
      return;
    }
    setSection(resolved.section);
  }, [routePath, navigate]);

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

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(res.projects || []);
    } catch (err) {
      console.warn('[StudioShell] Failed to load projects:', err);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleSelectSection = (id: ConsoleSectionId) => {
    if (ALL_STUDIO_NAV_ITEMS.some((item) => item.id === id)) {
      const studioId = id as StudioSectionId;
      setSection(studioId);
      setMobileOpen(false);
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', `/studio/${studioId}`);
      }
      return;
    }
    // If an embedded overview widget links to an Agent Console section, switch cleanly
    setMobileOpen(false);
    navigate(`/console/${id}`);
  };

  const handleSwitchProduct = (mode: 'agents' | 'models') => {
    setMobileOpen(false);
    if (mode === 'agents') {
      navigate('/console');
    } else {
      navigate('/studio');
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

  return (
    <div className="oz-marketing min-h-screen bg-oz-mist text-oz-ink flex flex-col lg:flex-row">
      <a
        href="#studio-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-none focus:bg-oz-indigo focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-oz-white"
      >
        Skip to Model Studio content
      </a>

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-oz-line lg:bg-oz-white lg:text-oz-ink">
        <div className="flex h-14 items-center justify-between border-b border-oz-line bg-oz-white px-5">
          <StudioBrandMark onClick={() => navigate('/')} />
        </div>

        <div className="border-b border-oz-line px-4 py-3">
          <div className="rounded-none border border-oz-line bg-oz-mist px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-oz-muted">
              <span>Model Studio</span>
              {activeOrg?.role && (
                <span className="rounded-none border border-oz-lime bg-oz-ink px-1.5 py-0.5 text-[10px] font-semibold text-oz-lime">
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

        <nav aria-label="Model Studio Navigation" className="flex-1 p-3 overflow-y-auto space-y-5">
          {STUDIO_NAV_GROUPS.map((group) => (
            <div key={group.category}>
              <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-oz-muted">
                {group.category}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  const gate = getNavQuotaGate(item.id, tenantPlan);
                  return (
                    <div key={item.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => handleSelectSection(item.id)}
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
                                ? 'bg-oz-ink text-oz-lime border-oz-ink'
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
                          onClick={() => handleSelectSection('billing')}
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
          ))}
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
          aria-label="Model Studio Navigation Drawer"
          className="fixed inset-0 z-50 flex lg:hidden bg-oz-ink/50 backdrop-blur-xs"
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col border-r border-oz-line bg-oz-white text-oz-ink">
            <div className="flex h-14 items-center justify-between border-b border-oz-line bg-oz-white px-5">
              <StudioBrandMark
                onClick={() => {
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
              <ProductSwitcher
                active="models"
                onSelect={handleSwitchProduct}
                className="w-full justify-between [&>button]:flex-1 [&>button]:justify-center"
              />
            </div>
            <nav
              aria-label="Mobile Model Studio Navigation"
              className="flex-1 p-3 overflow-y-auto space-y-4"
            >
              {STUDIO_NAV_GROUPS.map((group) => (
                <div key={group.category}>
                  <div className="px-2 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-oz-muted">
                    {group.category}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = section === item.id;
                      const gate = getNavQuotaGate(item.id, tenantPlan);
                      return (
                        <div key={item.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => handleSelectSection(item.id)}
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
                              <span
                                className={cn(
                                  'font-mono text-[9px] font-bold px-1 rounded-none shrink-0 border',
                                  active
                                    ? 'bg-oz-ink text-oz-lime border-oz-ink'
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
                              onClick={() => handleSelectSection('billing')}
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
              ))}
            </nav>
            <div className="border-t border-oz-line p-4 bg-oz-white">
              <button
                type="button"
                onClick={() => void logout()}
                className="flex w-full min-h-[44px] items-center justify-center gap-1.5 rounded-none border border-oz-ink bg-oz-white py-2 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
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
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-oz-line bg-oz-white px-4 sm:px-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open Model Studio navigation"
              onClick={() => setMobileOpen(true)}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-none border border-oz-ink bg-oz-white text-oz-ink lg:hidden cursor-pointer"
            >
              <Menu className="size-4" />
            </button>
            <span className="truncate font-mono text-xs text-oz-muted">
              <span className="hidden sm:inline text-oz-ink font-semibold">Model Studio</span>
              <span className="hidden sm:inline"> / </span>
              <span className="font-semibold text-oz-ink">
                {ALL_STUDIO_NAV_ITEMS.find((i) => i.id === section)?.label}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ProductSwitcher
              active="models"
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
          </div>
        </header>

        <main id="studio-main-content" tabIndex={-1} className="flex-1 p-4 sm:p-8 outline-none bg-oz-mist">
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
                    Verify <span className="font-mono font-semibold text-amber-950">{user.email}</span> to manage connectors, datasets, fine-tuning jobs, and billing.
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
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none bg-oz-indigo px-3.5 py-1.5 text-xs font-semibold text-oz-white hover:bg-oz-indigo-hover disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {verifyBusy ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                  <span>Resend Verification Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshAuth()}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>Refresh Status</span>
                </button>
              </div>
            </div>
          )}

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
                  <span className="font-mono text-xs text-oz-muted">Loading studio section...</span>
                </div>
              }
            >
              <MountReveal key={section}>
                {section === 'model-intelligence' && (
                  <ModelIntelligenceOverviewSection onNavigateSection={handleSelectSection} />
                )}
                {section === 'connectors' && <ConnectorsSection />}
                {section === 'vault' && <RawVaultSection selectedProjectId={selectedProjectId} />}
                {section === 'spaces' && <KnowledgeSpacesSection selectedProjectId={selectedProjectId} />}
                {section === 'retrieval' && <RetrievalLabSection selectedProjectId={selectedProjectId} />}
                {section === 'models' && <ModelsSection />}
                {section === 'workspace' && <AiWorkspaceSection />}
                {section === 'training' && <TrainingStudioSection />}
                {section === 'evaluation' && <ModelEvaluationSection />}
                {section === 'modelops' && <ModelOpsSection selectedProjectId={selectedProjectId} />}
                {section === 'temporal' && (
                  <TemporalIntelligenceSection selectedProjectId={selectedProjectId} />
                )}
                {section === 'gie-ontology' && <GieOntologySection />}
                {section === 'gie-entities' && <GieEntitiesSection />}
                {section === 'gie-graph' && <GieGraphSection />}
                {section === 'gie-verification' && <GieVerificationSection />}
                {section === 'gie-acquisition' && <GieAcquisitionSection />}
                {section === 'billing' && <BillingSection />}
                {section === 'settings' && <SettingsSection />}
              </MountReveal>
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
