import { test, expect, dismissSetupWizardIfPresent } from './fixtures';

test.describe('Persistent onboarding checklist flow', () => {
  test('fresh tenant sees checklist, creating an API key checks off step 1, dismiss persists across reload', async ({
    authenticatedPage: page,
  }) => {
    // 1. Fresh tenant enters Console Overview and sees Get started checklist at 0/5 done
    await page.goto('/console/overview');
    await dismissSetupWizardIfPresent(page);
    const checklist = page.getByRole('region', { name: 'Get started checklist' });
    await expect(checklist).toBeVisible();
    await expect(checklist.getByText('0/5 done')).toBeVisible();

    // 2. Navigate to API Keys and create one
    await checklist.getByRole('button', { name: /Create your first API key/i }).click();
    await expect(page.getByPlaceholder(/Key label/i)).toBeVisible();
    await page.getByPlaceholder(/Key label/i).fill('E2E Onboarding Key');

    const createKeyRes = page.waitForResponse(
      (res) => res.url().includes('/api/keys') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Create Key' }).click();
    expect((await createKeyRes).status()).toBeLessThan(300);

    // 3. Return to Overview: server confirms api_key step complete (1/5 done)
    await page.goto('/console/overview');
    await expect(checklist).toBeVisible();
    await expect(checklist.getByText('1/5 done')).toBeVisible();

    // 4. Dismiss checklist and verify it stays hidden after full reload
    const dismissRes = page.waitForResponse(
      (res) => res.url().includes('/api/model-intelligence/onboarding/dismiss') && res.request().method() === 'POST'
    );
    await checklist.getByRole('button', { name: "Don't show again" }).click();
    expect((await dismissRes).status()).toBe(200);
    await expect(checklist).toBeHidden();

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Get started checklist' })).toHaveCount(0);
  });
});
