import { expect, test } from '@playwright/test';

test('pricing renders all 5 tier cards at 375x667 mobile without horizontal overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/pricing');

  const cards = page.locator('article');
  await expect(cards).toHaveCount(5);

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
});
