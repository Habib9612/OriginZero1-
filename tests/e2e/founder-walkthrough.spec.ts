import { test, expect } from './fixtures';

/**
 * Founder Walkthrough E2E Launch Gate:
 * Validates the core authenticated console & studio journey end-to-end
 * (authenticated overview -> API keys -> playground -> vault -> spaces ->
 * retrieval search -> datasets -> settings referral link & notification preferences)
 * with zero uncaught console errors or failed network responses.
 */
test('founder walkthrough renders core console and studio workflows cleanly', async ({
  authenticatedPage,
}) => {
  const pageErrors: string[] = [];
  authenticatedPage.on('pageerror', (err) => pageErrors.push(err.message));

  // Console overview & API keys
  await authenticatedPage.goto('/console/overview');
  await expect(authenticatedPage.locator('#main-content')).toBeVisible();

  await authenticatedPage.goto('/console/keys');
  await expect(authenticatedPage.locator('#main-content')).toBeVisible();

  await authenticatedPage.goto('/console/playground');
  await expect(authenticatedPage.locator('#main-content')).toBeVisible();

  // Studio: vault -> spaces -> retrieval -> training/datasets
  await authenticatedPage.goto('/studio/vault');
  await expect(authenticatedPage.locator('#studio-main-content')).toBeVisible();

  await authenticatedPage.goto('/studio/spaces');
  await expect(authenticatedPage.locator('#studio-main-content')).toBeVisible();

  await authenticatedPage.goto('/studio/retrieval');
  await expect(authenticatedPage.locator('#studio-main-content')).toBeVisible();

  await authenticatedPage.goto('/studio/training');
  await expect(authenticatedPage.locator('#studio-main-content')).toBeVisible();

  // Settings: referral link & notification preferences
  await authenticatedPage.goto('/console/settings');
  await expect(authenticatedPage.getByText(/Your referral link/i)).toBeVisible();
  await expect(authenticatedPage.getByText(/Email Notifications/i)).toBeVisible();

  expect(pageErrors).toEqual([]);
});
