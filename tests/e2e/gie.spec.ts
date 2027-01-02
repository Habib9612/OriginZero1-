import { test, expect } from './fixtures';

const GIE_ROUTES = [
  { path: '/studio/gie-ontology', heading: 'Data model' },
  { path: '/studio/gie-entities', heading: 'Entity matching' },
  { path: '/studio/gie-graph', heading: 'Knowledge graph' },
  { path: '/studio/gie-verification', heading: 'Fact checking' },
];

test.describe('GIE sections with feature flag enabled', () => {
  test.skip(
    process.env.ORIGINZERO_GIE_ENABLED === 'false',
    'Skipped when ORIGINZERO_GIE_ENABLED=false'
  );

  test('all four GIE sections load data or designed empty states without errors', async ({
    authenticatedPage: page,
  }) => {
    for (const section of GIE_ROUTES) {
      await page.goto(section.path);
      await expect(page.getByRole('heading', { name: section.heading })).toBeVisible();
      const bodyText = (await page.locator('#studio-main-content').innerText()).trim();
      expect(bodyText.length).toBeGreaterThan(20);
      expect(bodyText).not.toContain('This feature is off.');
    }
  });
});

test.describe('GIE sections with feature flag disabled', () => {
  test('all four GIE sections display the plain flag-off message instead of errors', async ({
    authenticatedPage: page,
  }) => {
    await page.route('**/api/v1/gie/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ enabled: false }),
      });
    });

    for (const section of GIE_ROUTES) {
      await page.goto(section.path);
      await expect(
        page.getByText(/This feature is off\. Ask your admin to set ORIGINZERO_GIE_ENABLED=true\./i)
      ).toBeVisible();
    }
  });
});
