import { expect, test } from '@playwright/test';

test('product switcher toggles cleanly between /console and /studio', async ({ page }) => {
  const email = `e2e-switch-${Date.now()}@originzero.test`;

  await page.goto('/signup?product=agents');
  await page.locator('#auth-name').fill('Switch Tester');
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('TestPass123!');
  await page.getByRole('button', { name: 'Create Account' }).click();

  await expect(page).toHaveURL(/\/console(\/|$)/);
  const switcher = page.getByRole('group', { name: 'Switch OriginZero product' });

  await switcher.getByRole('button', { name: /^Models$/i }).click();
  await expect(page).toHaveURL(/\/studio(\/|$)/);
  await expect(page.getByRole('navigation', { name: 'Model Studio Navigation' })).toBeVisible();

  await switcher.getByRole('button', { name: /^Agents$/i }).click();
  await expect(page).toHaveURL(/\/console(\/|$)/);
  await expect(page.getByRole('navigation', { name: 'Console Navigation' })).toBeVisible();
});
