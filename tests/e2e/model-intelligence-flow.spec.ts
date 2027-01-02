import { test, expect } from './fixtures';

test.describe('Model Intelligence end-to-end flow @slow', () => {
  test('fresh tenant sees designed empty states, uploads a document, creates a space, and runs search', async ({
    authenticatedPage: page,
  }) => {
    // 1. Fresh tenant sees designed empty state in Document vault
    await page.goto('/studio/vault');
    await expect(page.getByRole('heading', { name: 'Document vault' })).toBeVisible();
    await expect(page.getByText('No documents yet')).toBeVisible();

    // 2. Upload a small text file to Document vault
    const fileInput = page.locator('input[type="file"]').first();
    const uploadResponse = page.waitForResponse(
      (res) => res.url().includes('/api/model-intelligence/vault') && res.request().method() === 'POST'
    );
    await fileInput.setInputFiles({
      name: 'e2e-handbook.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('OriginZero E2E Handbook: encryption controls and incident response SLA.'),
    });
    const uploaded = await uploadResponse;
    expect(uploaded.status(), `Vault upload failed (${uploaded.status()})`).toBeLessThan(300);
    await expect(page.getByText('e2e-handbook.txt').first()).toBeVisible();

    // 3. Fresh tenant sees designed empty state in Knowledge spaces, then creates one
    await page.goto('/studio/spaces');
    await expect(page.getByRole('heading', { name: 'Knowledge spaces' })).toBeVisible();
    await expect(page.getByText('No knowledge spaces yet')).toBeVisible();

    await page.getByRole('button', { name: /Create space/i }).first().click();
    await page.getByPlaceholder('e.g. Legal Contracts, Support Playbook').fill('E2E Handbook Space');
    const createSpaceResponse = page.waitForResponse(
      (res) => res.url().includes('/api/model-intelligence/spaces') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Create Space', exact: true }).click();
    const createdSpace = await createSpaceResponse;
    expect(createdSpace.status()).toBeLessThan(300);
    await expect(page.getByText('E2E Handbook Space').first()).toBeVisible();

    // 4. Open Search playground and run a query cleanly
    await page.goto('/studio/retrieval');
    await expect(page.getByRole('heading', { name: 'Search playground' })).toBeVisible();
    await page
      .getByPlaceholder(/Query authorized knowledge/i)
      .fill('encryption controls');
    const searchResponse = page.waitForResponse(
      (res) => res.url().includes('/api/model-intelligence/retrieval/search') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /Run Retrieval/i }).click();
    const searchRes = await searchResponse;
    expect(searchRes.status()).toBeLessThan(400);
    await expect(page.locator('#studio-main-content')).not.toBeEmpty();
  });
});
