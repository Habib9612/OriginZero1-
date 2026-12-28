import { expect, test } from '@playwright/test';

test('signup with ?product=models lands in /studio with Model Studio nav only', async ({ page }) => {
  const email = `e2e-models-${Date.now()}@originzero.test`;

  await page.goto('/signup?product=models');
  await page.locator('#auth-name').fill('Model Tester');
  await page.locator('#auth-org').fill('Model E2E Org');
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('TestPass123!');
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/studio(\/|$)/);
  const nav = page.getByRole('navigation', { name: 'Model Studio Navigation' });
  await expect(nav.getByRole('button', { name: /Training Studio/i })).toBeVisible();
  await expect(nav.getByRole('button', { name: /^Playground$/i })).toHaveCount(0);
});
