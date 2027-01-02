import { test, expect } from '@playwright/test';

test.describe('Landing & Docs critical flows', () => {
  test('landing hero renders, navigation links resolve, and docs quickstart copy button works', async ({
    page,
    context,
    isMobile,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    if (!isMobile) {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    }

    await page.goto('/');
    await expect(page.locator('h1').first()).toBeVisible();

    // Check internal navigation links do not return 404
    const hrefs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('header a[href^="/"]'))
        .map((a) => a.getAttribute('href') || '')
        .filter((h) => h && !h.startsWith('/console') && !h.startsWith('/studio'));
    });
    for (const href of Array.from(new Set(hrefs)).slice(0, 6)) {
      const resp = await page.request.get(href);
      expect(resp.status(), `Expected ${href} not to 404`).toBeLessThan(400);
    }

    // Mobile hamburger check
    if (isMobile) {
      const menuBtn = page
        .locator('header button[aria-expanded], header button[aria-label*="menu" i]')
        .first();
      if (await menuBtn.isVisible().catch(() => false)) {
        await menuBtn.click();
        await expect(page.locator('a[href="/docs"]').last()).toBeVisible();
      }
    }

    // Navigate to Docs page and verify 3 groups + quickstart default + copy feedback
    await page.goto('/docs');
    if (!isMobile) {
      await expect(page.getByText('Start here').first()).toBeVisible();
      await expect(page.getByText('Use the platform').first()).toBeVisible();
      await expect(page.getByText('Go further').first()).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: /Make your first call/i })).toBeVisible();

    const copyBtn = page.getByRole('button', { name: 'Copy code' }).first();
    await copyBtn.click();
    await expect(page.getByRole('button', { name: 'Code copied' }).first()).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
