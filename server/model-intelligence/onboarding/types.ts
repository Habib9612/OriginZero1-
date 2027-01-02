/**
 * OriginZero — Per-Tenant Persistent Onboarding Checklist Types.
 */

export const ONBOARDING_ITEM_KEYS = [
  'api_key',
  'first_retrieve',
  'first_document',
  'first_space',
  'first_search',
] as const;

export type OnboardingChecklistKey = (typeof ONBOARDING_ITEM_KEYS)[number];

export const ONBOARDING_DISMISSED_KEY = 'checklist_dismissed' as const;

export type OnboardingStoredKey = OnboardingChecklistKey | typeof ONBOARDING_DISMISSED_KEY;

export interface OnboardingItemState {
  key: OnboardingChecklistKey;
  completed: boolean;
  completedAt: string | null;
}

export interface TenantOnboardingResponse {
  dismissed: boolean;
  allComplete: boolean;
  completedCount: number;
  totalCount: number;
  items: OnboardingItemState[];
}

export interface DismissOnboardingResponse {
  ok: true;
  dismissed: true;
  dismissedAt: string;
}
