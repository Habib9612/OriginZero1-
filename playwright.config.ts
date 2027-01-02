import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const LOCAL_SHELL_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
].filter((p): p is string => Boolean(p));

const detectedExecutable = LOCAL_SHELL_CANDIDATES.find((p) => fs.existsSync(p));
const defaultBaseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:3911';
const serverPort = new URL(defaultBaseUrl).port || '3911';
const gieEnabled = process.env.ORIGINZERO_GIE_ENABLED ?? 'true';
const useExternalServer = Boolean(process.env.E2E_BASE_URL);

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: defaultBaseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: process.env.CI ? 'retain-on-failure' : 'off',
    ...(detectedExecutable
      ? {
          launchOptions: {
            executablePath: detectedExecutable,
            headless: true,
          },
        }
      : {}),
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: {
        viewport: { width: 1280, height: 720 },
      },
    },
    {
      name: 'mobile-chrome',
      use: {
        viewport: { width: 412, height: 915 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  ...(useExternalServer
    ? {}
    : {
        webServer: {
          command: `npm run build && PORT=${serverPort} NODE_ENV=test ORIGINZERO_ALLOW_UNVERIFIED_DEV=true ORIGINZERO_GIE_ENABLED=${gieEnabled} ORIGINZERO_SESSION_SECRET=e2e-test-secret-0123456789abcdef node dist-server/server.mjs`,
          url: `${defaultBaseUrl}/api/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 90_000,
        },
      }),
});
