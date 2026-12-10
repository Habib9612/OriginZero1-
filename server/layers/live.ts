import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

const SYSTEM_CHROMIUM_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];

function discoverPlaywrightBinaries(cacheDirs: string[]): string[] {
  const found: Array<{priority: number; revision: number; filePath: string}> = [];
  const seenDirs = new Set<string>();

  for (const dir of cacheDirs) {
    if (!dir || seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      const shellMatch = /^chromium_headless_shell-(\d+)$/.exec(entry);
      if (shellMatch) {
        const rev = Number(shellMatch[1]);
        const rels = [
          'chrome-headless-shell-linux64/chrome-headless-shell',
          'chrome-linux/headless_shell',
          'chrome-headless-shell-mac-arm64/chrome-headless-shell',
          'chrome-headless-shell-mac-x64/chrome-headless-shell',
        ];
        for (const rel of rels) {
          const full = path.join(dir, entry, rel);
          if (fs.existsSync(full)) {
            found.push({priority: 1, revision: rev, filePath: full});
          }
        }
        continue;
      }

      const fullMatch = /^chromium-(\d+)$/.exec(entry);
      if (fullMatch) {
        const rev = Number(fullMatch[1]);
        const rels = ['chrome-linux64/chrome', 'chrome-linux/chrome'];
        for (const rel of rels) {
          const full = path.join(dir, entry, rel);
          if (fs.existsSync(full)) {
            found.push({priority: 2, revision: rev, filePath: full});
          }
        }
      }
    }
  }

  // Prefer headless shell (lighter memory/CPU), highest revision first
  found.sort((a, b) => a.priority - b.priority || b.revision - a.revision);
  return found.map((f) => f.filePath);
}

export function findChromiumExecutable(customPath?: string | null): string | undefined {
  const explicit = [customPath, process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH].filter(
    (p): p is string => Boolean(p && p.trim())
  );
  for (const candidate of explicit) {
    if (fs.existsSync(candidate)) return candidate;
  }

  try {
    const defaultPwPath = chromium.executablePath();
    if (defaultPwPath && fs.existsSync(defaultPwPath)) {
      return defaultPwPath;
    }
  } catch {
    // Ignore playwright default resolution failure
  }

  const cacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() || '',
    '/ms-playwright',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
  ].filter(Boolean);

  const discovered = discoverPlaywrightBinaries(cacheDirs);
  if (discovered.length > 0) {
    return discovered[0];
  }

  return SYSTEM_CHROMIUM_PATHS.find((candidate) => fs.existsSync(candidate));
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

export interface LiveBrowserPoolStats {
  connected: boolean;
  activeContexts: number;
  rendersSinceLaunch: number;
  maxRendersPerBrowser: number;
  maxTotalBytesPerRender: number;
  totalLaunches: number;
  totalRecycles: number;
  totalDisconnectRecoveries: number;
}

export class LocalPlaywrightRenderer implements BrowserRenderer {
  readonly mode = 'local_playwright' as const;
  private browserPromise: Promise<Browser> | null = null;
  private activeBrowser: Browser | null = null;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly executablePath?: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxRendersPerBrowser: number;
  private readonly maxTotalBytesPerRender: number;
  private rendersSinceLaunch = 0;
  private totalLaunches = 0;
  private totalRecycles = 0;
  private totalDisconnectRecoveries = 0;
  private needsRecycle = false;
  private closingIntentionally = false;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    maxConcurrentBrowsers = 2,
    executablePath?: string,
    defaultTimeoutMs = 8000,
    options: {maxRendersPerBrowser?: number; maxTotalBytesPerRender?: number} = {}
  ) {
    this.semaphore = new ConcurrencySemaphore(maxConcurrentBrowsers);
    this.executablePath = executablePath ?? findChromiumExecutable();
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.maxRendersPerBrowser = Math.max(1, options.maxRendersPerBrowser ?? 100);
    this.maxTotalBytesPerRender = Math.max(64 * 1024, options.maxTotalBytesPerRender ?? 8 * 1024 * 1024);
  }

  getPoolStats(): LiveBrowserPoolStats {
    return {
      connected: Boolean(this.activeBrowser && this.activeBrowser.isConnected()),
      activeContexts: this.semaphore.getActiveCount(),
      rendersSinceLaunch: this.rendersSinceLaunch,
      maxRendersPerBrowser: this.maxRendersPerBrowser,
      maxTotalBytesPerRender: this.maxTotalBytesPerRender,
      totalLaunches: this.totalLaunches,
      totalRecycles: this.totalRecycles,
      totalDisconnectRecoveries: this.totalDisconnectRecoveries,
    };
  }

  private async getBrowser(): Promise<Browser> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    if (this.activeBrowser && !this.activeBrowser.isConnected()) {
      this.activeBrowser = null;
      this.browserPromise = null;
      this.rendersSinceLaunch = 0;
      this.needsRecycle = false;
    }

    if (!this.browserPromise) {
      const executablePath = this.executablePath ?? findChromiumExecutable();
      const launched = chromium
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
        .then((browser) => {
          this.activeBrowser = browser;
          this.rendersSinceLaunch = 0;
          this.needsRecycle = false;
          this.totalLaunches += 1;
          browser.on('disconnected', () => {
            if (this.browserPromise === launched || this.activeBrowser === browser) {
              this.browserPromise = null;
              this.activeBrowser = null;
              this.rendersSinceLaunch = 0;
              this.needsRecycle = false;
              if (!this.closingIntentionally) {
                this.totalDisconnectRecoveries += 1;
              }
            }
          });
          return browser;
        })
        .catch((err) => {
          if (this.browserPromise === launched) {
            this.browserPromise = null;
            this.activeBrowser = null;
          }
          throw err;
        });
      this.browserPromise = launched;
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
    let cumulativeBytes = 0;
    let byteBudgetExceeded = false;
    try {
      const browser = await this.getBrowser();
      this.rendersSinceLaunch += 1;
      if (this.rendersSinceLaunch >= this.maxRendersPerBrowser) {
        this.needsRecycle = true;
      }

      context = await browser.newContext({
        userAgent: 'OriginZero-Browser/2.0 (+https://originzero.dev)',
        viewport: {width: 1280, height: 800},
        javaScriptEnabled: true,
        ignoreHTTPSErrors: false,
        bypassCSP: false,
      });

      // Enforce per-request SSRF + resource blocking + cumulative byte budget inside Chromium context
      await context.route('**/*', async (route) => {
        const req = route.request();
        const reqUrl = req.url();
        const resourceType = req.resourceType();

        // Block heavy non-textual assets to minimize bandwidth and CPU exhaustion
        if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') {
          await route.abort().catch(() => {});
          return;
        }

        // Stop fetching additional subresources once cumulative per-render byte budget is hit
        if (byteBudgetExceeded && !req.isNavigationRequest()) {
          await route.abort('blockedbyclient').catch(() => {});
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

      page.on('response', (resp) => {
        if (byteBudgetExceeded) return;
        const clHeader = resp.headers()['content-length'];
        const declared = clHeader ? Number(clHeader) : NaN;
        if (Number.isFinite(declared) && declared > 0) {
          cumulativeBytes += declared;
          if (cumulativeBytes >= this.maxTotalBytesPerRender) {
            byteBudgetExceeded = true;
          }
          return;
        }
        // Fallback accounting for chunked responses without Content-Length
        void resp
          .body()
          .then((buf) => {
            cumulativeBytes += buf.byteLength;
            if (cumulativeBytes >= this.maxTotalBytesPerRender) {
              byteBudgetExceeded = true;
            }
          })
          .catch(() => {});
      });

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
        if (!byteBudgetExceeded) {
          await page.waitForLoadState('networkidle', {timeout: 1800}).catch(() => {});
        }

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
      // If Chromium crashed mid-render, clear stale handle so the next call relaunches cleanly
      if (this.activeBrowser && !this.activeBrowser.isConnected()) {
        this.activeBrowser = null;
        this.browserPromise = null;
        this.rendersSinceLaunch = 0;
        this.needsRecycle = false;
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
      if (this.needsRecycle && this.semaphore.getActiveCount() === 0) {
        this.totalRecycles += 1;
        await this.close();
      } else {
        this.scheduleIdleClose();
      }
    }
  }

  async close(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const promise = this.browserPromise;
    this.browserPromise = null;
    this.activeBrowser = null;
    this.rendersSinceLaunch = 0;
    this.needsRecycle = false;
    if (promise) {
      this.closingIntentionally = true;
      try {
        const browser = await promise.catch(() => null);
        if (browser && browser.isConnected()) {
          await browser.close().catch(() => {});
        }
      } finally {
        this.closingIntentionally = false;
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

export function getContainerMemoryMb(): number {
  const osMemMb = Math.floor(os.totalmem() / (1024 * 1024));
  const cgroupFiles = [
    '/sys/fs/cgroup/memory.max',
    '/sys/fs/cgroup/memory/memory.limit_in_bytes',
  ];
  for (const file of cgroupFiles) {
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (!raw || raw === 'max') continue;
      const bytes = Number(raw);
      if (Number.isFinite(bytes) && bytes > 0 && bytes < os.totalmem()) {
        return Math.floor(bytes / (1024 * 1024));
      }
    } catch {
      // Ignore cgroup read errors on non-cgroup hosts
    }
  }
  return osMemMb;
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
    const containerMemMb = getContainerMemoryMb();
    if (cfg.minMemoryMb > 0 && containerMemMb < cfg.minMemoryMb) {
      return new DisabledBrowserRenderer(
        `LIVE local Chromium disabled because container RAM (${containerMemMb} MB) is below ORIGINZERO_LIVE_MIN_MEMORY_MB (${cfg.minMemoryMb} MB); increase container memory or set BROWSER_SERVICE_URL.`
      );
    }
    return new LocalPlaywrightRenderer(cfg.maxConcurrentBrowsers, executablePath, cfg.timeoutMs, {
      maxRendersPerBrowser: cfg.maxRendersPerBrowser,
      maxTotalBytesPerRender: cfg.maxTotalBytesPerRender,
    });
  }
  return new DisabledBrowserRenderer(
    'No remote BROWSER_SERVICE_URL or local Chromium binary found; LIVE disabled gracefully while GHOST and LITE remain operational.'
  );
}
