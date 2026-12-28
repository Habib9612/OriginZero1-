import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const LOCAL_SHELL_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
].filter((p): p is string => Boolean(p));

const detectedExecutable = LOCAL_SHELL_CANDIDATES.find((p) => fs.existsSync(p));

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3911',
    viewport: { width: 1280, height: 720 },
    trace: 'on-first-retry',
    ...(detectedExecutable
      ? {
          launchOptions: {
            executablePath: detectedExecutable,
            headless: true,
          },
        }
      : {}),
  },
  webServer: {
    command:
      'npm run build && PORT=3911 NODE_ENV=production ORIGINZERO_SESSION_SECRET=e2e-test-secret-0123456789abcdef node dist-server/server.mjs',
    url: 'http://127.0.0.1:3911/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
