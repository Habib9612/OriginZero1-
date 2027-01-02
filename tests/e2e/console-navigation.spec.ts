import { test, expect, assertNoHorizontalOverflow, dismissSetupWizardIfPresent } from './fixtures';

test.describe('Console & Studio navigation @slow', () => {
  test('all visible nav items render without page errors or mobile overflow, and deep-link redirects work', async ({
    authenticatedPage: page,
    isMobile,
  }) => {
    // Deep-link /console/retrieval redirects to /studio/retrieval (Search playground)
    await page.goto('/console/retrieval');
    await expect(page).toHaveURL(/\/studio\/retrieval$/);
    await expect(page.getByRole('heading', { name: 'Search playground' })).toBeVisible();

    // Agent Console: walk every visible nav button
    await page.goto('/console');
    await dismissSetupWizardIfPresent(page);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

    if (!isMobile) {
      const consoleNav = page.getByRole('navigation', { name: 'Console Navigation' });
      const consoleButtons = consoleNav.locator('button');
      const consoleCount = await consoleButtons.count();
      expect(consoleCount).toBeGreaterThanOrEqual(10);

      for (let i = 0; i < consoleCount; i++) {
        const btn = consoleNav.locator('button').nth(i);
        const text = (await btn.textContent())?.trim() || '';
        await btn.click();
        await page.waitForTimeout(200);
        const mainText = (await page.locator('#main-content').innerText()).trim();
        expect(mainText.length, `Console section "${text}" should render content`).toBeGreaterThan(20);
      }

      // Model Studio: walk every visible nav button
      await page.goto('/studio');
      await expect(page.getByRole('heading', { name: 'Overview: your data' })).toBeVisible();
      const studioNav = page.getByRole('navigation', { name: 'Model Studio Navigation' });
      const studioButtons = studioNav.locator('button');
      const studioCount = await studioButtons.count();
      expect(studioCount).toBeGreaterThanOrEqual(12);

      for (let i = 0; i < studioCount; i++) {
        const btn = studioNav.locator('button').nth(i);
        const text = (await btn.textContent())?.trim() || '';
        await btn.click();
        await page.waitForTimeout(200);
        const mainText = (await page.locator('#studio-main-content').innerText()).trim();
        expect(mainText.length, `Studio section "${text}" should render content`).toBeGreaterThan(20);
      }
    }

    // 375px horizontal overflow check on both shells
    await page.goto('/console');
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 375);

    await page.goto('/studio/retrieval');
    await expect(page.getByRole('heading', { name: 'Search playground' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 375);
  });
});
