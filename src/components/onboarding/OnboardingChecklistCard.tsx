import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, Flag } from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type { ConsoleSectionId } from '@/src/components/dashboard/types';

interface OnboardingStep {
  stepNumber: number;
  key: string;
  title: string;
  description: string;
  completed: boolean;
  isPrimaryMilestone?: boolean;
  recommendedAction?: string;
  sectionTarget: ConsoleSectionId;
}

interface OnboardingStateDto {
  tenantId: string;
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  activated: boolean;
  primaryMilestoneKey: string;
  steps: OnboardingStep[];
}

export function OnboardingChecklistCard({
  onNavigateSection,
  onResumeWizard,
}: {
  onNavigateSection: (section: ConsoleSectionId) => void;
  onResumeWizard?: () => void;
}) {
  const [state, setState] = useState<OnboardingStateDto | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const loadState = useCallback(async () => {
    try {
      const res = await apiRequest<OnboardingStateDto>('/api/commercial/onboarding');
      setState(res);
    } catch {}
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  if (!state) return null;

  return (
    <section
      aria-label="Workspace Onboarding Progress"
      className="rounded-none border border-oz-line bg-oz-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-oz-line">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="font-display text-sm font-semibold text-oz-ink">
              Customer Onboarding &amp; Activation
            </h3>
            <span className="font-mono text-xs tabular-nums text-oz-indigo font-semibold">
              {state.completedCount}/{state.totalSteps} steps ({state.progressPct}%)
            </span>
            <span
              className={cn(
                'font-mono text-xs font-medium',
                state.activated ? 'text-emerald-700' : 'text-amber-700'
              )}
            >
              {state.activated ? 'Activated (first API request completed)' : 'Awaiting first successful API request'}
            </span>
          </div>
          <div className="h-1.5 w-full max-w-md overflow-hidden bg-oz-stone">
            <div
              className="h-full bg-oz-indigo transition-all"
              style={{ width: `${Math.max(4, state.progressPct)}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onResumeWizard && !state.activated && (
            <button
              type="button"
              onClick={onResumeWizard}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-none bg-oz-indigo px-3.5 py-1 text-xs font-semibold text-oz-white hover:bg-oz-indigo-hover cursor-pointer whitespace-nowrap transition-colors"
            >
              <span>Guided Wizard</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex min-h-[36px] items-center rounded-none border border-oz-ink bg-oz-white px-3.5 py-1 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer transition-colors"
          >
            {collapsed ? 'Show Steps' : 'Hide Steps'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 grid grid-cols-1 gap-x-6 divide-y divide-border md:grid-cols-2">
          {state.steps.map((step) => (
            <div
              key={step.key}
              className="flex items-center justify-between gap-3 py-2.5 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {step.completed ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                ) : step.isPrimaryMilestone ? (
                  <Flag className="mt-0.5 size-4 shrink-0 text-brand-accent" />
                ) : (
                  <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground/45" />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {String(step.stepNumber).padStart(2, '0')}
                    </span>
                    <span className={cn(step.completed && 'line-through text-muted-foreground')}>
                      {step.title}
                    </span>
                    {step.isPrimaryMilestone && (
                      <span className="font-mono text-[10px] font-semibold uppercase text-brand-accent">
                        Primary Milestone
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">{step.description}</p>
                </div>
              </div>

              {!step.completed && (
                <button
                  type="button"
                  onClick={() => onNavigateSection(step.sectionTarget)}
                  className="shrink-0 font-mono text-[11px] font-medium text-brand-accent hover:underline cursor-pointer"
                >
                  {step.recommendedAction || 'Open'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
