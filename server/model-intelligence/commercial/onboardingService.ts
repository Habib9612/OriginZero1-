/**
 * OriginZero Phase 10 — Self-Service Customer Onboarding & Product Analytics Service.
 *
 * Tracks the 10-step onboarding lifecycle derived from real persisted database state
 * plus recorded funnel milestones, with "first_api_request" as the primary activation milestone.
 */
import {CommercialStore, currentPeriodKey} from './commercialStore.ts';
import type {OnboardingChecklistStep, OnboardingStateResponse} from './types.ts';

export class OnboardingService {
  readonly store: CommercialStore;

  constructor(store = new CommercialStore()) {
    this.store = store;
  }

  async getOnboardingState(input: {
    tenantId: string;
    userId?: string | null;
    emailVerified?: boolean;
  }): Promise<OnboardingStateResponse> {
    await this.store.ensureSeeded();
    const periodKey = currentPeriodKey();

    const [sub, live, analyticsEvents, hasOrgCount, userVerifiedFlag] = await Promise.all([
      this.store.getOrCreateSubscription(input.tenantId),
      this.store.getLivePlatformConsumption(input.tenantId, periodKey),
      this.store.listProductAnalyticsEvents(input.tenantId, 200),
      this.store.safeScalarQuery(`SELECT COUNT(*) FROM organizations WHERE org_id = ?`, [input.tenantId]),
      input.userId
        ? this.store.safeScalarQuery(`SELECT email_verified FROM users WHERE id = ?`, [input.userId])
        : Promise.resolve(0),
    ]);

    const recordedSteps = new Set(
      analyticsEvents
        .map((e) => e.milestoneStep || e.eventName)
        .filter(Boolean)
    );

    const isEmailVerified = Boolean(input.emailVerified || userVerifiedFlag > 0 || recordedSteps.has('verify_email'));
    const hasOrg = hasOrgCount > 0 || recordedSteps.has('create_organization') || Boolean(input.tenantId);
    const hasProject = live.projectsCount > 0 || recordedSteps.has('create_project');
    const hasPlanSelected = Boolean(sub.planCode) && (sub.planCode !== 'FREE' || recordedSteps.has('choose_plan') || hasProject);
    const hasApiKey = live.apiKeysCount > 0 || recordedSteps.has('generate_api_key');
    const hasConnectedSource =
      live.connectorsCount > 0 ||
      live.vaultFilesCount > 0 ||
      live.spacesCount > 0 ||
      recordedSteps.has('connect_source');
    const hasConfiguredModel = live.modelsCount > 0 || recordedSteps.has('configure_model');
    const hasFirstApiRequest =
      live.successfulRetrievalsCount > 0 ||
      live.meteredRequestsCount > 0 ||
      recordedSteps.has('first_api_request');
    const hasEvidenceResponse =
      live.workspaceMessagesWithEvidenceCount > 0 ||
      live.successfulRetrievalsCount > 0 ||
      recordedSteps.has('evidence_response_viewed');

    const steps: OnboardingChecklistStep[] = [
      {
        stepNumber: 1,
        key: 'register_account',
        title: 'Register Account',
        description: 'Create your OriginZero workspace login.',
        completed: true,
        sectionTarget: 'overview',
      },
      {
        stepNumber: 2,
        key: 'verify_email',
        title: 'Verify Email',
        description: 'Confirm ownership of your email address to enable API key minting and live requests.',
        completed: isEmailVerified,
        recommendedAction: 'Verify email link',
        sectionTarget: 'settings',
      },
      {
        stepNumber: 3,
        key: 'create_organization',
        title: 'Create Organization',
        description: 'Set up your isolated tenant organization boundary.',
        completed: hasOrg,
        sectionTarget: 'settings',
      },
      {
        stepNumber: 4,
        key: 'create_project',
        title: 'Create First Project',
        description: 'Create a development or production project to group keys and telemetry.',
        completed: hasProject,
        recommendedAction: 'Create Project',
        sectionTarget: 'projects',
      },
      {
        stepNumber: 5,
        key: 'choose_plan',
        title: 'Choose Subscription Plan',
        description: 'Confirm Free sandbox or upgrade to a commercial tier with higher quotas.',
        completed: hasPlanSelected,
        recommendedAction: 'Review Plans',
        sectionTarget: 'billing',
      },
      {
        stepNumber: 6,
        key: 'generate_api_key',
        title: 'Generate API Key',
        description: 'Issue an HMAC-hashed API key for SDK and MCP access.',
        completed: hasApiKey,
        recommendedAction: 'Issue API Key',
        sectionTarget: 'keys',
      },
      {
        stepNumber: 7,
        key: 'connect_source',
        title: 'Connect Data Source or Vault',
        description: 'Upload private documents to Raw Vault or connect an external data source.',
        completed: hasConnectedSource,
        recommendedAction: 'Connect Source',
        sectionTarget: 'connectors',
      },
      {
        stepNumber: 8,
        key: 'configure_model',
        title: 'Configure AI Model (BYOM)',
        description: 'Attach an OpenAI, Gemini, Anthropic, or custom model endpoint to your workspace.',
        completed: hasConfiguredModel,
        recommendedAction: 'Configure Model',
        sectionTarget: 'models',
      },
      {
        stepNumber: 9,
        key: 'first_api_request',
        title: 'Make First Successful API Request',
        description: 'Primary activation milestone: run your first live retrieval or hybrid query.',
        completed: hasFirstApiRequest,
        isPrimaryMilestone: true,
        recommendedAction: 'Open Playground',
        sectionTarget: 'playground',
      },
      {
        stepNumber: 10,
        key: 'evidence_response_viewed',
        title: 'Inspect Evidence-Backed Response',
        description: 'Verify grounded citations, trace steps, and quality score in OriginZero.',
        completed: hasEvidenceResponse,
        recommendedAction: 'Open Retrieval Lab',
        sectionTarget: 'retrieval',
      },
    ];

    const completedCount = steps.filter((s) => s.completed).length;

    return {
      tenantId: input.tenantId,
      completedCount,
      totalSteps: steps.length,
      progressPct: Math.round((completedCount / steps.length) * 100),
      activated: hasFirstApiRequest,
      primaryMilestoneKey: 'first_api_request',
      steps,
      summary: {
        projectsCount: live.projectsCount,
        apiKeysCount: live.apiKeysCount,
        planCode: sub.planCode,
        connectorsCount: live.connectorsCount,
        vaultFilesCount: live.vaultFilesCount,
        modelsCount: live.modelsCount,
        totalRequests: live.meteredRequestsCount,
        successfulRequests: live.successfulRetrievalsCount,
        evidenceResponsesCount: live.workspaceMessagesWithEvidenceCount + live.successfulRetrievalsCount,
      },
    };
  }

  async trackEvent(input: {
    tenantId: string;
    userId?: string | null;
    projectId?: string | null;
    eventName: string;
    milestoneStep?: string | null;
    properties?: Record<string, unknown>;
  }) {
    return this.store.recordProductAnalyticsEvent(input);
  }

  async getProductAnalyticsSummary(tenantId: string) {
    const events = await this.store.listProductAnalyticsEvents(tenantId, 200);
    const countsByEvent: Record<string, number> = {};
    for (const e of events) {
      countsByEvent[e.eventName] = (countsByEvent[e.eventName] || 0) + 1;
    }
    return {
      tenantId,
      totalEvents: events.length,
      countsByEvent,
      recentEvents: events.slice(0, 25),
    };
  }
}
