import crypto from 'node:crypto';
import { test, expect } from '@playwright/test';
import { cleanupTenantInSqlite, dismissSetupWizardIfPresent } from './fixtures';

test.describe('Authentication critical flows', () => {
  test('register, logout, wrong password rejected, login succeeds, protected route redirects to sign-in', async ({
    page,
  }) => {
    const uid = crypto.randomBytes(6).toString('hex');
    const email = `e2e-auth-${uid}@originzero.test`;
    const password = `AuthPass!${uid}`;
    let userId = '';
    let orgId = '';

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    try {
      // 1. Register a brand-new account via signup UI
      await page.goto('/signup?product=agents');
      await page.locator('#auth-name').fill('Auth Flow Tester');
      await page.locator('#auth-org').fill(`Auth Org ${uid}`);
      await page.locator('#auth-email').fill(email);
      await page.locator('#auth-password').fill(password);

      const registerPromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/register') && res.request().method() === 'POST'
      );
      await page.getByRole('button', { name: 'Create Account' }).click();
      const registerRes = await registerPromise;
      expect(registerRes.status()).toBe(201);
      const regBody = (await registerRes.json()) as {
        user?: { id?: string; defaultOrgId?: string };
        organization?: { orgId?: string };
      };
      userId = regBody.user?.id || '';
      orgId = regBody.organization?.orgId || regBody.user?.defaultOrgId || '';

      // Lands on Agent Console (shows setup wizard first for brand-new tenant)
      await expect(page).toHaveURL(/\/console(\/|$)/);
      await dismissSetupWizardIfPresent(page);
      await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

      // 2. Log out returns to marketing / login view, protected route is gated again
      const signOutBtn = page.getByRole('button', { name: /Sign Out/i }).first();
      if (await signOutBtn.isVisible().catch(() => false)) {
        await signOutBtn.click();
      } else {
        // Mobile drawer
        await page.getByRole('button', { name: 'Open navigation' }).click();
        await page.getByRole('button', { name: /Sign Out/i }).first().click();
      }
      await page.goto('/console');
      await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();

      // 3. Wrong password shows an inline error and denies console access
      await page.locator('#auth-email').fill(email);
      await page.locator('#auth-password').fill('CompletelyWrongPassword!99');
      await page.getByRole('button', { name: 'Sign In' }).click();
      await expect(page.getByText(/invalid|incorrect|failed|wrong/i).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();

      // 4. Correct password logs in and opens Console Overview
      await page.locator('#auth-password').fill(password);
      await page.getByRole('button', { name: 'Sign In' }).click();
      await expect(page).toHaveURL(/\/console(\/|$)/);
      await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      cleanupTenantInSqlite(userId, orgId);
    }
  });
});
