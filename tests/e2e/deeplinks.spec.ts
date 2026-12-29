import { expect, test } from '@playwright/test';

test('deep-link redirects across /console and /studio and handles unknown console sections', async ({
  page,
}) => {
  const email = `e2e-links-${Date.now()}@originzero.test`;

  await page.goto('/signup?product=agents');
  await page.locator('#auth-name').fill('DeepLink Tester');
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('TestPass123!');
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(/\/console(\/|$)/);

  await page.goto('/console/training?tab=jobs');
  await expect(page).toHaveURL(/\/studio\/training\?tab=jobs$/);

  await page.goto('/studio/playground?mode=fast');
  await expect(page).toHaveURL(/\/console\/playground\?mode=fast$/);

  await page.goto('/studio/nonexistent');
  await expect(page).toHaveURL(/\/studio\/nonexistent$/);
  const studioNav = page.getByRole('navigation', { name: 'Model Studio Navigation' });
  await expect(studioNav.getByRole('button', { name: /^Overview Core$/i })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(page.locator('#studio-main-content')).not.toBeEmpty();

  await page.goto('/console/nonexistent');
  await expect(page).toHaveURL(/\/console\/nonexistent$/);
  await expect(page.locator('#main-content')).not.toBeEmpty();
  const consoleNav = page.getByRole('navigation', { name: 'Console Navigation' });
  await consoleNav.getByRole('button', { name: /^Overview$/i }).click();
  await expect(page).toHaveURL(/\/console\/overview$/);
  await expect(consoleNav.getByRole('button', { name: /^Overview$/i })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(page.locator('#main-content')).not.toBeEmpty();
});
