import { test, expect } from './fixtures';

test.describe('Web retrieval flow', () => {
  test('playground submits a URL with mocked upstream response and traced request appears in Request History', async ({
    authenticatedPage: page,
  }) => {
    const mockRequestId = 'req_e2e_mock_001';

    // Intercept retrieval and requests APIs so CI never hits external hosts
    await page.route('**/api/retrieve', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          requestId: mockRequestId,
          traceId: 'tr_e2e_mock_001',
          url: 'https://fixture.originzero.local/article',
          finalUrl: 'https://fixture.originzero.local/article',
          selectedLayer: 'lite_http',
          cacheStatus: 'miss',
          httpStatus: 200,
          latencyMs: 42,
          qualityScore: 94,
          content: {
            title: 'Fixture Article',
            markdown: '# Fixture Article\n\nDeterministic E2E retrieval content.',
            text: 'Fixture Article Deterministic E2E retrieval content.',
            wordCount: 7,
          },
          decision: { reason: 'Direct fetch passed quality threshold.' },
          steps: [
            { stage: 'cache_lookup', outcome: 'miss', durationMs: 2, detail: 'No cached entry' },
            { stage: 'lite_http', outcome: 'hit', durationMs: 40, detail: 'HTTP 200 OK' },
          ],
        }),
      });
    });

    await page.route('**/api/requests?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              requestId: mockRequestId,
              traceId: 'tr_e2e_mock_001',
              url: 'https://fixture.originzero.local/article',
              hostname: 'fixture.originzero.local',
              layer: 'lite_http',
              cacheStatus: 'miss',
              httpStatus: 200,
              resultStatus: 'ok',
              latencyMs: 42,
              qualityScore: 94,
              failed: false,
              timestamp: new Date().toISOString(),
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        }),
      });
    });

    await page.goto('/console/playground');
    await expect(page.locator('#dash-pg-url')).toBeVisible();
    await page.locator('#dash-pg-url').fill('https://fixture.originzero.local/article');
    await page.getByRole('button', { name: /Execute Request/i }).click();

    await expect(page.getByText(/Fixture Article|lite_http|94/i).first()).toBeVisible();

    await page.goto('/console/requests');
    await expect(page.getByText(mockRequestId)).toBeVisible();
  });
});
