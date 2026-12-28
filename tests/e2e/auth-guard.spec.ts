import { expect, test } from '@playwright/test';

test('unauthenticated /studio and /console render the login view', async ({ page }) => {
  await page.goto('/studio');
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
  await expect(page.getByText('OriginZero Model Studio').first()).toBeVisible();

  await page.goto('/console');
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
  await expect(page.locator('#auth-email')).toBeVisible();
});
