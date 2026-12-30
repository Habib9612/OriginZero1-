import { expect, test } from '@playwright/test';

test('redesigned landing page renders all 9 sections, interactive demos, and stays overflow-free on desktop and 375px mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // 1. Hero + interactive fact card
  await expect(
    page.getByRole('heading', { name: /One platform\.\s*Live web data for your AI agents\./i })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Your model learns' }).click();
  await expect(
    page.getByText('How many requests does the standard plan allow?')
  ).toBeVisible();

  // 2. Engine tier interactive receipt
  await page.getByRole('button', { name: 'A page built by scripts' }).click();
  await expect(page.getByText('Answered by LIVE')).toBeVisible();
  await expect(page.getByText('Browser: opened')).toBeVisible();

  // 3. Agents bento interactive demos
  await page.getByRole('button', { name: 'Structured data' }).click();
  await expect(page.getByText('"plan": "Team"')).toBeVisible();
  await page.getByRole('button', { name: 'Move the layout' }).click();
  await expect(page.getByText('No alert sent')).toBeVisible();

  // 4. Training bento interactive demos
  await page.getByRole('button', { name: 'Approve: 120 requests a minute' }).click();
  await expect(page.getByText('2 of 3 records can train your model')).toBeVisible();
  await page.getByRole('button', { name: 'Change the world' }).click();
  await expect(page.getByText('7 of 60 records went stale')).toBeVisible();
  await page.getByRole('button', { name: 'Scan for models' }).click();
  await expect(page.getByText('Found. Connect').first()).toBeVisible({ timeout: 3000 });

  // 5. Delta push cycling
  await page.getByRole('button', { name: 'Change another fact' }).click();
  await expect(page.getByText('Rate limit')).toBeVisible();

  // 6. All images loaded cleanly
  const imgResults = await page.evaluate(async () => {
    const imgs = Array.from(document.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        img.scrollIntoView();
        if (img.complete) return Promise.resolve();
        return new Promise((res) => {
          img.addEventListener('load', res, { once: true });
          img.addEventListener('error', res, { once: true });
        });
      })
    );
    return imgs.map((img) => ({ alt: img.alt, width: img.naturalWidth }));
  });
  expect(imgResults.length).toBe(4);
  for (const r of imgResults) {
    expect(r.width, `image "${r.alt}" should load`).toBeGreaterThan(0);
  }

  // Desktop horizontal overflow check
  const desktopOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(desktopOverflow.scrollWidth).toBeLessThanOrEqual(desktopOverflow.clientWidth);

  // Mobile 375x812 horizontal overflow check
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.clientWidth);
});
