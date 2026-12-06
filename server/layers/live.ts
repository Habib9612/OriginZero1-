import fs from 'node:fs';
import {chromium, type Browser, type BrowserContext} from 'playwright-core';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {
  ConcurrencyLimitError,
  ConcurrencySemaphore,
  RequestCancelledError,
} from '../reliability/resilience.ts';
import {resolveAndPinPublicUrl, SsrfBlockedError, type SsrfValidationOptions} from '../security/ssrf.ts';
import {extractFromHtml, type LiteExtraction} from './lite.ts';

export interface LiveRenderOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  ssrfOptions?: SsrfValidationOptions;
}

export interface LiveRenderResult {
  executed: boolean;
  finalUrl: string;
  httpStatus: number;
  durationMs: number;
  extraction?: LiteExtraction;
  error?: string;
}

export interface BrowserRenderer {
  readonly mode: 'local_playwright' | 'remote_service' | 'disabled';
  render(url: string, options?: LiveRenderOptions): Promise<LiveRenderResult>;
  close(): Promise<void>;
}

const DEFAULT_HEADLESS_PATHS = [
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];

export function findChromiumExecutable(customPath?: string | null): string | undefined {
  const candidates = [customPath, process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, ...DEFAULT_HEADLESS_PATHS].filter(
    (p): p is string => Boolean(p && p.trim())
  );
  return candidates.find((candidate) => fs.existsSync(candidate));
}

export class DisabledBrowserRenderer implements BrowserRenderer {
  readonly mode = 'disabled' as const;
  private readonly reason: string;

  constructor(
    reason = 'LIVE browser layer is disabled or unavailable in this environment; GHOST and LITE remain operational.'
  ) {
    this.reason = reason;
  }

  async render(rawUrl: string): Promise<LiveRenderResult> {
    return {
      executed: false,
      finalUrl: rawUrl,
      httpStatus: 503,
      durationMs: 0,
      error: this.reason,
    };
  }

  async close(): Promise<void> {
    // Nothing to clean up
  }
}

export class LocalPlaywrightRenderer implements BrowserRenderer {
  readonly mode = 'local_playwright' as const;
  private browserPromise: Promise<Browser> | null = null;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly executablePath?: string;
  private readonly defaultTimeoutMs: number;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    maxConcurrentBrowsers = 2,
    executablePath?: string,
    defaultTimeoutMs = 8000
  ) {
    this.semaphore = new ConcurrencySemaphore(maxConcurrentBrowsers);
    this.executablePath = executablePath ?? findChromiumExecutable();
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  private async getBrowser(): Promise<Browser> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    if (!this.browserPromise) {
      const executablePath = this.executablePath ?? findChromiumExecutable();
      this.browserPromise = chromium
        .launch({
          headless: true,
          ...(executablePath ? {executablePath} : {}),
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-extensions',
            '--disable-background-networking',
          ],
        })
        .catch((err) => {
          this.browserPromise = null;
          throw err;
        });
    }

    return this.browserPromise;
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.semaphore.getActiveCount() === 0 && this.browserPromise) {
        void this.close();
      }
    }, 60_000);
    this.idleTimer.unref();
  }

  async render(rawUrl: string, options: LiveRenderOptions = {}): Promise<LiveRenderResult> {
    const startTime = performance.now();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }

    // Validate entry URL before touching Chromium
    const pinned = await resolveAndPinPublicUrl(rawUrl, options.ssrfOptions);

    if (!this.semaphore.tryAcquire()) {
      throw new ConcurrencyLimitError('LIVE browser pool is at capacity; retry shortly.');
    }

    let context: BrowserContext | null = null;
    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        userAgent: 'OriginZero-Browser/2.0 (+https://originzero.dev)',
        viewport: {width: 1280, height: 800},
        javaScriptEnabled: true,
        ignoreHTTPSErrors: false,
        bypassCSP: false,
      });

      // Enforce per-request SSRF + resource blocking inside Chromium context
      await context.route('**/*', async (route) => {
        const req = route.request();
        const reqUrl = req.url();
        const resourceType = req.resourceType();

        // Block heavy non-textual assets to minimize bandwidth and CPU exhaustion
        if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') {
          await route.abort().catch(() => {});
          return;
        }

        // Allow data/blob subresources from same page script runtime only if non-navigation
        if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
          if (req.isNavigationRequest()) {
            await route.abort().catch(() => {});
          } else {
            await route.continue().catch(() => {});
          }
          return;
        }

        try {
          await resolveAndPinPublicUrl(reqUrl, options.ssrfOptions);
          await route.continue().catch(() => {});
        } catch {
          await route.abort('blockedbyclient').catch(() => {});
        }
      });

      const page = await context.newPage();
      page.setDefaultNavigationTimeout(timeoutMs);
      page.setDefaultTimeout(timeoutMs);

      const abortHandler = () => {
        void page.close().catch(() => {});
      };
      options.signal?.addEventListener('abort', abortHandler, {once: true});

      try {
        const response = await page.goto(pinned.url.toString(), {
          waitUntil: 'domcontentloaded',
          timeout: timeoutMs,
        });

        // Allow brief hydration window without waiting indefinitely on long-polling sockets
        await page.waitForLoadState('networkidle', {timeout: 1800}).catch(() => {});

        const finalUrl = page.url();
        await resolveAndPinPublicUrl(finalUrl, options.ssrfOptions);

        const httpStatus = response ? response.status() : 200;
        const html = (await page.content()).slice(0, 1024 * 1024);
        const extraction = extractFromHtml(html, finalUrl);

        return {
          executed: true,
          finalUrl,
          httpStatus,
          durationMs: Math.max(1, Math.round(performance.now() - startTime)),
          extraction,
        };
      } finally {
        options.signal?.removeEventListener('abort', abortHandler);
      }
    } catch (err) {
      if (err instanceof SsrfBlockedError || err instanceof RequestCancelledError) {
        throw err;
      }
      return {
        executed: false,
        finalUrl: rawUrl,
        httpStatus: 502,
        durationMs: Math.max(1, Math.round(performance.now() - startTime)),
        error: err instanceof Error ? err.message : 'Browser rendering failed.',
      };
    } finally {
      if (context) {
        await context.close().catch(() => {});
      }
      this.semaphore.release();
      this.scheduleIdleClose();
    }
  }

  async close(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const promise = this.browserPromise;
    this.browserPromise = null;
    if (promise) {
      const browser = await promise.catch(() => null);
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }
}

export class RemoteBrowserServiceRenderer implements BrowserRenderer {
  readonly mode = 'remote_service' as const;
  private readonly serviceUrl: string;
  private readonly serviceToken?: string;
  private readonly defaultTimeoutMs: number;

  constructor(serviceUrl: string, serviceToken?: string, defaultTimeoutMs = 8000) {
    this.serviceUrl = serviceUrl.replace(/\/+$/, '');
    this.serviceToken = serviceToken;
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  async render(url: string, options: LiveRenderOptions = {}): Promise<LiveRenderResult> {
    const startTime = performance.now();
    await resolveAndPinPublicUrl(url, options.ssrfOptions);

    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }

    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (this.serviceToken) {
      headers.Authorization = `Bearer ${this.serviceToken}`;
    }

    try {
      const combinedSignal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs + 2000)])
        : AbortSignal.timeout(timeoutMs + 2000);

      const res = await fetch(`${this.serviceUrl}/render`, {
        method: 'POST',
        headers,
        body: JSON.stringify({url, timeoutMs}),
        signal: combinedSignal,
      });

      if (!res.ok) {
        return {
          executed: false,
          finalUrl: url,
          httpStatus: res.status,
          durationMs: Math.round(performance.now() - startTime),
          error: `Remote browser worker returned HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as {finalUrl: string; httpStatus: number; html: string};
      const extraction = extractFromHtml((data.html || '').slice(0, 1024 * 1024), data.finalUrl || url);
      return {
        executed: true,
        finalUrl: data.finalUrl || url,
        httpStatus: data.httpStatus || 200,
        durationMs: Math.round(performance.now() - startTime),
        extraction,
      };
    } catch (err) {
      if (options.signal?.aborted) {
        throw new RequestCancelledError();
      }
      return {
        executed: false,
        finalUrl: url,
        httpStatus: 503,
        durationMs: Math.max(1, Math.round(performance.now() - startTime)),
        error:
          err instanceof Error
            ? `Remote browser service unreachable (${err.message}); LIVE skipped cleanly.`
            : 'Remote browser service unreachable; LIVE skipped cleanly.',
      };
    }
  }

  async close(): Promise<void> {
    // Managed externally
  }
}

export function createBrowserRenderer(
  browserConfig?: OriginZeroConfig['browserService']
): BrowserRenderer {
  const cfg = browserConfig ?? loadOriginZeroConfig().browserService;
  if (!cfg.enabled) {
    return new DisabledBrowserRenderer(
      'LIVE browser layer disabled via environment configuration; GHOST and LITE remain operational.'
    );
  }
  if (cfg.url) {
    return new RemoteBrowserServiceRenderer(cfg.url, cfg.token ?? undefined, cfg.timeoutMs);
  }
  const executablePath = findChromiumExecutable(cfg.chromiumExecutablePath);
  if (executablePath) {
    return new LocalPlaywrightRenderer(cfg.maxConcurrentBrowsers, executablePath, cfg.timeoutMs);
  }
  return new DisabledBrowserRenderer(
    'No remote BROWSER_SERVICE_URL or local Chromium binary found; LIVE disabled gracefully while GHOST and LITE remain operational.'
  );
}
