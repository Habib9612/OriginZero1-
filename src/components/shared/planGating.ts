import { useEffect, useState } from 'react';
import { apiRequest } from '@/src/lib/apiClient';
import type { ConsoleSectionId } from '@/src/components/dashboard/types';

export interface TenantPlanLimits {
  maxProjects?: number;
  maxApiKeys?: number;
  maxConnectors?: number;
  maxSpaces?: number;
  maxEvalRuns?: number;
  maxMonitoringRules?: number;
  includedRequests?: number;
  includedTokens?: number;
}

export interface TenantPlanUsage {
  connectors?: number;
  spaces?: number;
  evalRuns?: number;
  monitoringRules?: number;
  projects?: number;
  apiKeys?: number;
  requests?: number;
  tokens?: number;
}

export interface TenantPlanState {
  planCode: string | null;
  planName: string | null;
  limits: TenantPlanLimits;
  usage: TenantPlanUsage;
  loaded: boolean;
}

export interface SoftGateInfo {
  badge: string;
  reason: string;
}

const DEFAULT_STATE: TenantPlanState = {
  planCode: null,
  planName: null,
  limits: {},
  usage: {},
  loaded: false,
};

function readNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

export function useTenantPlan(): TenantPlanState {
  const [state, setState] = useState<TenantPlanState>(DEFAULT_STATE);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const res = await apiRequest<any>('/api/commercial/subscription');
        if (cancelled) return;
        const planCode =
          typeof res?.subscription?.planCode === 'string'
            ? res.subscription.planCode.toUpperCase()
            : typeof res?.plan?.planCode === 'string'
              ? res.plan.planCode.toUpperCase()
              : null;
        const planName =
          typeof res?.plan?.displayName === 'string' ? res.plan.displayName : planCode;
        const limitsSource = res?.effectiveLimits ?? res?.plan ?? {};
        const usageCounts = res?.usage?.resourceCounts ?? res?.usage ?? {};

        setState({
          planCode,
          planName,
          limits: {
            maxProjects: readNumber(limitsSource.maxProjects),
            maxApiKeys: readNumber(limitsSource.maxApiKeys),
            maxConnectors: readNumber(limitsSource.maxConnectors),
            maxSpaces: readNumber(limitsSource.maxSpaces),
            maxEvalRuns: readNumber(limitsSource.maxEvalRuns),
            maxMonitoringRules: readNumber(limitsSource.maxMonitoringRules),
            includedRequests: readNumber(limitsSource.includedRequests),
            includedTokens: readNumber(limitsSource.includedTokens),
          },
          usage: {
            connectors: readNumber(usageCounts.connectors ?? usageCounts.activeConnectors),
            spaces: readNumber(usageCounts.spaces ?? usageCounts.activeSpaces),
            evalRuns: readNumber(usageCounts.evalRuns ?? usageCounts.evaluationRuns),
            monitoringRules: readNumber(usageCounts.monitoringRules ?? usageCounts.activeMonitoringRules),
            projects: readNumber(usageCounts.projects ?? usageCounts.activeProjects),
            apiKeys: readNumber(usageCounts.apiKeys ?? usageCounts.activeApiKeys),
            requests: readNumber(usageCounts.requests ?? usageCounts.requestsUsed),
            tokens: readNumber(usageCounts.tokens ?? usageCounts.tokensUsed),
          },
          loaded: true,
        });
      } catch {
        // Fallback gently if commercial endpoint is unavailable or email unverified
        if (!cancelled) {
          setState({ ...DEFAULT_STATE, loaded: true });
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}

/**
 * Returns soft-gate metadata for a navigation section.
 * NEVER hard-blocks a section — callers show an upgrade badge/CTA linking to Billing.
 */
export function getNavQuotaGate(
  sectionId: ConsoleSectionId,
  plan: TenantPlanState
): SoftGateInfo | null {
  if (!plan.loaded || !plan.planCode) return null;

  const isFree = plan.planCode === 'FREE';
  const { limits, usage } = plan;

  switch (sectionId) {
    case 'evaluation': {
      if (
        limits.maxEvalRuns !== undefined &&
        usage.evalRuns !== undefined &&
        usage.evalRuns >= limits.maxEvalRuns
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxEvalRuns} evaluation runs.`,
        };
      }
      if (isFree) {
        return {
          badge: 'Pro',
          reason: `Your FREE plan includes ${limits.maxEvalRuns ?? 20} evaluation runs. Upgrade for higher benchmark throughput.`,
        };
      }
      return null;
    }
    case 'modelops': {
      if (
        limits.maxMonitoringRules !== undefined &&
        usage.monitoringRules !== undefined &&
        usage.monitoringRules >= limits.maxMonitoringRules
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxMonitoringRules} monitoring rules.`,
        };
      }
      if (isFree) {
        return {
          badge: 'Pro',
          reason: `Your FREE plan includes ${limits.maxMonitoringRules ?? 5} monitoring rules. Upgrade for continuous production alerts.`,
        };
      }
      return null;
    }
    case 'connectors': {
      if (
        limits.maxConnectors !== undefined &&
        usage.connectors !== undefined &&
        usage.connectors >= limits.maxConnectors
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxConnectors} connectors.`,
        };
      }
      return null;
    }
    case 'spaces': {
      if (
        limits.maxSpaces !== undefined &&
        usage.spaces !== undefined &&
        usage.spaces >= limits.maxSpaces
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxSpaces} knowledge spaces.`,
        };
      }
      return null;
    }
    case 'projects': {
      if (
        limits.maxProjects !== undefined &&
        usage.projects !== undefined &&
        usage.projects >= limits.maxProjects
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxProjects} projects.`,
        };
      }
      return null;
    }
    case 'keys': {
      if (
        limits.maxApiKeys !== undefined &&
        usage.apiKeys !== undefined &&
        usage.apiKeys >= limits.maxApiKeys
      ) {
        return {
          badge: 'Upgrade',
          reason: `You have reached your ${plan.planCode} plan limit of ${limits.maxApiKeys} API keys.`,
        };
      }
      return null;
    }
    case 'benchmarks': {
      if (isFree) {
        return {
          badge: 'Pro',
          reason: 'Upgrade from FREE for higher-volume layer benchmarks and expanded request quotas.',
        };
      }
      return null;
    }
    default:
      return null;
  }
}
