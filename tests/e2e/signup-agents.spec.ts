import { expect, test } from '@playwright/test';

test('signup with ?product=agents lands in /console with Agent Console nav only', async ({ page }) => {
  const email = `e2e-agents-${Date.now()}@originzero.test`;

  await page.goto('/signup?product=agents');
  await page.locator('#auth-name').fill('Agent Tester');
  await page.locator('#auth-org').fill('Agent E2E Org');
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('TestPass123!');
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/console(\/|$)/);
  const nav = page.getByRole('navigation', { name: 'Console Navigation' });
  await expect(nav.getByRole('button', { name: /Request History/i })).toBeVisible();
  await expect(nav.getByRole('button', { name: /Training Studio/i })).toHaveCount(0);
});
