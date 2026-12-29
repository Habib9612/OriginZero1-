import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {Duplex} from 'node:stream';
import type {Browser, BrowserContext} from 'playwright-core';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {logStructured} from '../observability/telemetry.ts';
import {
  ConcurrencyLimitError,
  ConcurrencySemaphore,
  RequestCancelledError,
} from '../reliability/resilience.ts';
import {
  assertSafePort,
  assertSafeRedirectTarget,
  getEffectivePort,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
  type PinnedResolution,
  type SsrfValidationOptions,
} from '../security/ssrf.ts';
import {extractFromHtml, type LiteExtraction} from './lite.ts';
import {BrowserActionsDisabledError, BrowserActionsSecurityError} from '../intelligence/routerEngine.ts';
import {BrowserActionsSchema} from '../types.ts';
import type {z} from 'zod';

export interface LiveRenderOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  ssrfOptions?: SsrfValidationOptions;
  actions?: z.infer<typeof BrowserActionsSchema>;
}

export interface LiveRenderResult {
  executed: boolean;
  finalUrl: string;
  httpStatus: number;
  durationMs: number;
  extraction?: LiteExtraction;
  screenshots?: string[];
  actionTrace?: Array<{type: string; outcome: string; durationMs: number; detail: string}>;
  error?: string;
}

export type LiveDisabledReasonCode =
  | 'disabled_by_config'
  | 'insufficient_memory'
  | 'chromium_not_found'
  | 'unavailable';

export interface BrowserRenderer {
  readonly mode: 'local_playwright' | 'remote_service' | 'disabled';
  readonly disabledReasonCode?: LiveDisabledReasonCode;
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
  readonly disabledReasonCode: LiveDisabledReasonCode;
  private readonly reason: string;

  constructor(
    reason = 'LIVE browser layer is disabled or unavailable in this environment; GHOST and LITE remain operational.',
    reasonCode: LiveDisabledReasonCode = 'unavailable'
  ) {
    this.reason = reason;
    this.disabledReasonCode = reasonCode;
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

interface ProxySessionPolicy {
  secret: string;
  ssrfOptions?: SsrfValidationOptions;
  initialPort: string;
  onBlocked?: (reason: string) => void;
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function createStaticPinnedLookup(pinned: PinnedResolution) {
  return (
    _hostname: string,
    _opts: unknown,
    callback: (err: NodeJS.ErrnoException | null, address: string | Array<{address: string; family: number}>, family?: number) => void
  ) => {
    if (typeof _opts === 'object' && _opts !== null && (_opts as {all?: boolean}).all) {
      callback(null, [{address: pinned.address, family: pinned.family}]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

/**
 * Local forward HTTP/CONNECT proxy that keeps Chromium from resolving DNS or
 * opening direct outbound sockets. Every HTTP request and CONNECT tunnel is
 * authenticated per BrowserContext, validated with SSRF + port checks, and
 * connected exclusively to the pinned IP address resolved by Node.
 */
class PinnedBrowserEgressProxy {
  private server: http.Server | null = null;
  private listeningPort = 0;
  private startPromise: Promise<number> | null = null;
  private readonly sessions = new Map<string, ProxySessionPolicy>();

  get port(): number {
    return this.listeningPort;
  }

  registerSession(policy: ProxySessionPolicy): {id: string; secret: string} {
    const id = `ozp_${crypto.randomBytes(12).toString('hex')}`;
    this.sessions.set(id, policy);
    return {id, secret: policy.secret};
  }

  unregisterSession(id: string): void {
    this.sessions.delete(id);
  }

  private authenticate(headerVal: string | undefined): ProxySessionPolicy | null {
    if (!headerVal || !headerVal.startsWith('Basic ')) return null;
    try {
      const decoded = Buffer.from(headerVal.slice(6).trim(), 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      if (sep <= 0) return null;
      const user = decoded.slice(0, sep);
      const pass = decoded.slice(sep + 1);
      const session = this.sessions.get(user);
      if (!session || !timingSafeStrEqual(pass, session.secret)) return null;
      return session;
    } catch {
      return null;
    }
  }

  async ensureStarted(): Promise<number> {
    if (this.server && this.listeningPort > 0) {
      return this.listeningPort;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = new Promise<number>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        void this.handleHttpRequest(req, res);
      });

      srv.on('connect', (req, clientSocket, head) => {
        void this.handleConnectRequest(req, clientSocket, head);
      });

      srv.on('upgrade', (_req, socket) => {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
      });

      srv.once('error', (err) => {
        if (!this.listeningPort) {
          this.startPromise = null;
          reject(err);
        }
      });

      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          this.startPromise = null;
          srv.close();
          reject(new Error('Pinned egress proxy failed to bind loopback address.'));
          return;
        }
        this.server = srv;
        this.listeningPort = addr.port;
        resolve(addr.port);
      });
    });

    return this.startPromise;
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const session = this.authenticate(req.headers['proxy-authorization']);
    if (!session) {
      res.writeHead(407, {'Proxy-Authenticate': 'Basic realm="OriginZero"'});
      res.end('Proxy authentication required.');
      return;
    }

    if (req.headers.upgrade) {
      session.onBlocked?.(`Blocked unsupported upgrade protocol: ${req.headers.upgrade}`);
      res.writeHead(403, {
        'Content-Type': 'text/plain',
        'X-OriginZero-SSRF-Blocked': '1',
      });
      res.end('Protocol upgrade requests are blocked.');
      return;
    }

    const rawTarget = req.url || '';
    let pinned: PinnedResolution;
    try {
      pinned = await resolveAndPinPublicUrl(rawTarget, session.ssrfOptions);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blocked by SSRF policy.';
      session.onBlocked?.(msg);
      res.writeHead(403, {
        'Content-Type': 'text/plain',
        'X-OriginZero-SSRF-Blocked': '1',
      });
      res.end(msg);
      return;
    }

    if (pinned.url.protocol !== 'http:') {
      const msg = 'Plaintext proxy requests only permit http:// targets; use CONNECT for https://.';
      session.onBlocked?.(msg);
      res.writeHead(403, {
        'Content-Type': 'text/plain',
        'X-OriginZero-SSRF-Blocked': '1',
      });
      res.end(msg);
      return;
    }

    const cleanHeaders: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (lower === 'proxy-authorization' || lower === 'proxy-connection') continue;
      cleanHeaders[k] = v;
    }
    cleanHeaders.host = pinned.url.host;

    const port = Number(getEffectivePort(pinned.url));
    const upstreamReq = http.request(
      {
        host: pinned.address,
        port,
        family: pinned.family,
        method: req.method || 'GET',
        path: `${pinned.url.pathname}${pinned.url.search}` || '/',
        headers: cleanHeaders,
        timeout: 10_000,
        lookup: createStaticPinnedLookup(pinned) as unknown as typeof import('node:dns').lookup,
      },
      async (upstreamRes) => {
        // Validate any HTTP redirect target before passing 3xx back to Chromium
        const status = upstreamRes.statusCode ?? 200;
        if (status >= 300 && status < 400 && upstreamRes.headers.location) {
          try {
            const nextUrl = new URL(upstreamRes.headers.location, pinned.url);
            assertSafeRedirectTarget(pinned.url, nextUrl, session.initialPort);
            await resolveAndPinPublicUrl(nextUrl.toString(), session.ssrfOptions);
          } catch (redirErr) {
            upstreamRes.destroy();
            const msg = redirErr instanceof Error ? redirErr.message : 'Unsafe redirect blocked.';
            session.onBlocked?.(msg);
            if (!res.headersSent) {
              res.writeHead(403, {
                'Content-Type': 'text/plain',
                'X-OriginZero-SSRF-Blocked': '1',
              });
            }
            res.end(msg);
            return;
          }
        }
        res.writeHead(status, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );

    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(new Error('Upstream request timeout'));
      if (!res.headersSent) {
        res.writeHead(504, {'Content-Type': 'text/plain'});
      }
      if (!res.writableEnded) {
        res.end('Upstream connection timed out.');
      }
    });

    upstreamReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, {'Content-Type': 'text/plain'});
      }
      if (!res.writableEnded) {
        res.end('Upstream connection failed.');
      }
    });

    req.on('error', () => {
      upstreamReq.destroy();
    });
    res.on('close', () => {
      if (!res.writableFinished) {
        upstreamReq.destroy();
      }
    });

    req.pipe(upstreamReq);
  }

  private async handleConnectRequest(
    req: http.IncomingMessage,
    clientSocket: Duplex,
    head: Buffer
  ): Promise<void> {
    const session = this.authenticate(req.headers['proxy-authorization']);
    if (!session) {
      clientSocket.write(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="OriginZero"\r\n\r\n'
      );
      clientSocket.destroy();
      return;
    }

    const authority = (req.url || '').trim();
    let pinned: PinnedResolution;
    try {
      const candidateUrl = new URL(`https://${authority}`);
      assertSafePort(candidateUrl, session.ssrfOptions);
      pinned = await resolveAndPinPublicUrl(candidateUrl.toString(), session.ssrfOptions);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tunnel blocked by SSRF policy.';
      session.onBlocked?.(msg);
      clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const port = Number(getEffectivePort(pinned.url));
    const upstreamSocket = net.connect({
      host: pinned.address,
      port,
      family: pinned.family,
      lookup: createStaticPinnedLookup(pinned) as unknown as typeof import('node:dns').lookup,
    });
    upstreamSocket.setTimeout(15_000);

    upstreamSocket.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });

    upstreamSocket.on('timeout', () => {
      upstreamSocket.destroy();
      if (!clientSocket.destroyed) {
        clientSocket.destroy();
      }
    });

    upstreamSocket.on('error', () => {
      if (!clientSocket.destroyed) {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
      }
    });

    upstreamSocket.on('close', () => {
      if (!clientSocket.destroyed) {
        clientSocket.destroy();
      }
    });

    clientSocket.on('error', () => {
      upstreamSocket.destroy();
    });
    clientSocket.on('close', () => {
      if (!upstreamSocket.destroyed) {
        upstreamSocket.destroy();
      }
    });
  }

  async close(): Promise<void> {
    this.sessions.clear();
    const srv = this.server;
    this.server = null;
    this.listeningPort = 0;
    this.startPromise = null;
    if (srv) {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
}

export class LocalPlaywrightRenderer implements BrowserRenderer {
  readonly mode = 'local_playwright' as const;
  private browserPromise: Promise<Browser> | null = null;
  private activeBrowser: Browser | null = null;
  private readonly egressProxy = new PinnedBrowserEgressProxy();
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

  private async getBrowser(proxyPort: number): Promise<Browser> {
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
      const launched = import('playwright-core')
        .then(({chromium}) =>
          chromium.launch({
            headless: true,
            ...(executablePath ? {executablePath} : {}),
            args: [
              '--no-sandbox',
              '--disable-setuid-sandbox',
              '--disable-dev-shm-usage',
              '--disable-gpu',
              '--disable-extensions',
              '--disable-background-networking',
              `--proxy-server=http://127.0.0.1:${proxyPort}`,
              '--proxy-bypass-list=<-loopback>',
              '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
              '--disable-features=AsyncDns,DnsOverHttps',
              '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
            ],
          })
        )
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
    const initialEffectivePort = getEffectivePort(pinned.url);

    // Fail closed if pinned egress proxy cannot be started
    const proxyPort = await this.egressProxy.ensureStarted();

    if (!this.semaphore.tryAcquire()) {
      throw new ConcurrencyLimitError('LIVE browser pool is at capacity; retry shortly.');
    }

    let blockedNavigationSsrfReason: string | null = null;
    let lastProxyBlockedReason: string | null = null;
    let mainFrameCompleted = false;
    const proxySession = this.egressProxy.registerSession({
      secret: crypto.randomBytes(16).toString('hex'),
      ssrfOptions: options.ssrfOptions,
      initialPort: initialEffectivePort,
      onBlocked: (reason) => {
        lastProxyBlockedReason = reason;
      },
    });

    let context: BrowserContext | null = null;
    let cumulativeBytes = 0;
    let byteBudgetExceeded = false;
    try {
      const browser = await this.getBrowser(proxyPort);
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
        proxy: {
          server: `http://127.0.0.1:${proxyPort}`,
          username: proxySession.id,
          password: proxySession.secret,
        },
      });

      // Block all WebSocket channels inside headless extraction contexts
      await context.routeWebSocket('**/*', (ws) => {
        void ws.close({code: 1008, reason: 'Blocked by OriginZero SSRF policy'});
      });

      // Enforce per-request SSRF + redirect chain + port + resource blocking inside Chromium context
      await context.route('**/*', async (route) => {
        const req = route.request();
        const reqUrl = req.url();
        const resourceType = req.resourceType();

        let isMainFrameNav = false;
        try {
          isMainFrameNav = req.isNavigationRequest() && req.frame().parentFrame() === null;
        } catch {
          isMainFrameNav = false;
        }

        // Block WebSocket / FTP / File / custom schemes explicitly
        if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
          if (
            (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) &&
            !req.isNavigationRequest()
          ) {
            await route.continue().catch(() => {});
            return;
          }
          if (isMainFrameNav && !blockedNavigationSsrfReason) {
            blockedNavigationSsrfReason = `Blocked unsafe browser URL scheme: ${reqUrl.split(':')[0]}`;
          }
          await route.abort('blockedbyclient').catch(() => {});
          return;
        }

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

        try {
          const prevReq = req.redirectedFrom();
          if (prevReq) {
            const fromUrl = new URL(prevReq.url());
            const toUrl = new URL(reqUrl);
            assertSafeRedirectTarget(fromUrl, toUrl, initialEffectivePort);
          }
          await resolveAndPinPublicUrl(reqUrl, options.ssrfOptions);
          await route.continue().catch(() => {});
        } catch (err) {
          if (isMainFrameNav) {
            blockedNavigationSsrfReason =
              blockedNavigationSsrfReason ??
              (err instanceof Error ? err.message : 'Browser navigation blocked by SSRF policy.');
          }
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

      mainFrameCompleted = false;
      try {
        const response = await page.goto(pinned.url.toString(), {
          waitUntil: 'domcontentloaded',
          timeout: timeoutMs,
        });
        mainFrameCompleted = Boolean(response);

        // Allow brief hydration window without waiting indefinitely on long-polling sockets
        if (!byteBudgetExceeded) {
          await page.waitForLoadState('networkidle', {timeout: 1800}).catch(() => {});
        }

        if (blockedNavigationSsrfReason) {
          throw new SsrfBlockedError(blockedNavigationSsrfReason);
        }

        if (
          response &&
          response.status() === 403 &&
          response.headers()['x-originzero-ssrf-blocked'] === '1'
        ) {
          throw new SsrfBlockedError(lastProxyBlockedReason || 'Browser navigation blocked by SSRF policy.');
        }

        const screenshots: string[] = [];
        const actionTrace: Array<{type: string; outcome: string; durationMs: number; detail: string}> = [];
        if (options.actions && options.actions.length > 0) {
          await executeScopedBrowserActions(
            page,
            options.actions,
            options.ssrfOptions,
            null,
            screenshots,
            actionTrace,
            pinned.url.hostname.toLowerCase()
          );
          if (blockedNavigationSsrfReason) {
            throw new SsrfBlockedError(blockedNavigationSsrfReason);
          }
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
          ...(screenshots.length > 0 ? {screenshots} : {}),
          ...(actionTrace.length > 0 ? {actionTrace} : {}),
        };
      } finally {
        options.signal?.removeEventListener('abort', abortHandler);
      }
    } catch (err) {
      if (blockedNavigationSsrfReason) {
        throw new SsrfBlockedError(blockedNavigationSsrfReason);
      }
      if (
        lastProxyBlockedReason &&
        !mainFrameCompleted &&
        !(err instanceof RequestCancelledError) &&
        !(err instanceof SsrfBlockedError) &&
        !(err instanceof BrowserActionsSecurityError)
      ) {
        // Only escalate proxy block if main frame itself failed rather than an isolated background subresource
        throw new SsrfBlockedError(lastProxyBlockedReason);
      }
      if (
        err instanceof SsrfBlockedError ||
        err instanceof RequestCancelledError ||
        err instanceof BrowserActionsSecurityError
      ) {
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
      this.egressProxy.unregisterSession(proxySession.id);
      if (context) {
        await context.close().catch(() => {});
      }
      this.semaphore.release();
      if (this.needsRecycle && this.semaphore.getActiveCount() === 0) {
        this.totalRecycles += 1;
        await this.closeBrowserOnly();
      } else {
        this.scheduleIdleClose();
      }
    }
  }

  private async closeBrowserOnly(): Promise<void> {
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

  async close(): Promise<void> {
    await this.closeBrowserOnly();
    await this.egressProxy.close();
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
      logStructured('warn', 'remote_browser_unreachable', {
        error: err instanceof Error ? err.message : 'Remote browser service unreachable',
      });
      return {
        executed: false,
        finalUrl: url,
        httpStatus: 503,
        durationMs: Math.max(1, Math.round(performance.now() - startTime)),
        error: 'Remote browser service unreachable; LIVE skipped cleanly.',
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
  browserConfig?: OriginZeroConfig['browserService'],
  getMemoryMb: () => number = getContainerMemoryMb
): BrowserRenderer {
  const cfg = browserConfig ?? loadOriginZeroConfig().browserService;
  if (!cfg.enabled) {
    return new DisabledBrowserRenderer(
      'LIVE browser layer disabled via environment configuration; GHOST and LITE remain operational.',
      'disabled_by_config'
    );
  }
  if (cfg.url) {
    return new RemoteBrowserServiceRenderer(cfg.url, cfg.token ?? undefined, cfg.timeoutMs);
  }
  const executablePath = findChromiumExecutable(cfg.chromiumExecutablePath);
  if (executablePath) {
    const containerMemMb = getMemoryMb();
    if (cfg.minMemoryMb > 0 && containerMemMb < cfg.minMemoryMb) {
      return new DisabledBrowserRenderer(
        `LIVE local Chromium disabled because container RAM (${containerMemMb} MB) is below ORIGINZERO_LIVE_MIN_MEMORY_MB (${cfg.minMemoryMb} MB); increase container memory or set BROWSER_SERVICE_URL.`,
        'insufficient_memory'
      );
    }
    return new LocalPlaywrightRenderer(cfg.maxConcurrentBrowsers, executablePath, cfg.timeoutMs, {
      maxRendersPerBrowser: cfg.maxRendersPerBrowser,
      maxTotalBytesPerRender: cfg.maxTotalBytesPerRender,
    });
  }
  return new DisabledBrowserRenderer(
    'No remote BROWSER_SERVICE_URL or local Chromium binary found; LIVE disabled gracefully while GHOST and LITE remain operational.',
    'chromium_not_found'
  );
}

export interface BrowserActionExecutionInput {
  url: string;
  actions: z.infer<typeof BrowserActionsSchema>;
  tenantId?: string;
  timeoutMs?: number;
  ssrfOptions?: SsrfValidationOptions;
}

export interface BrowserActionExecutionResult {
  executed: boolean;
  finalUrl: string;
  httpStatus: number;
  durationMs: number;
  markdown: string;
  screenshots: string[];
  stepsExecuted: number;
  error?: string;
}

export async function executeScopedBrowserActions(
  arg1: any,
  arg2?: any,
  arg3?: any,
  arg4?: any,
  arg5?: any,
  arg6?: any,
  arg7?: any
): Promise<any> {
  if (arg1 && typeof arg1 === 'object' && 'url' in arg1 && 'actions' in arg1) {
    const input = arg1 as BrowserActionExecutionInput;
    const config = arg2 as OriginZeroConfig | undefined;
    const cfg = config ?? loadOriginZeroConfig();
    if (!cfg.browserService.browserActionsEnabled) {
      throw new BrowserActionsDisabledError();
    }

    for (const action of input.actions) {
      if (action.type === 'click' || action.type === 'type' || action.type === 'wait_for_selector') {
        const sel = action.selector.toLowerCase();
        if (
          sel.includes('password') ||
          sel.includes('passwd') ||
          sel.includes('credit') ||
          sel.includes('card') ||
          sel.includes('ssn') ||
          sel.includes('social-security') ||
          sel.includes('cvv') ||
          sel.includes('pin') ||
          sel.includes('type="password"')
        ) {
          throw new BrowserActionsSecurityError(
            `Security policy violation: Interaction with sensitive input selector "${action.selector}" is blocked.`
          );
        }
      }
    }

    const parsedActions = BrowserActionsSchema.parse(input.actions);
    const started = performance.now();
    const pinned = await resolveAndPinPublicUrl(input.url, input.ssrfOptions);
    const startHostname = pinned.url.hostname.toLowerCase();

    const execPath = findChromiumExecutable(cfg.browserService.chromiumExecutablePath);
    if (!execPath) {
      throw new Error('Chromium executable not found for browser actions execution.');
    }

    let playwright: any;
    try {
      playwright = await import('playwright-core');
    } catch {
      throw new Error('playwright-core package is not available.');
    }

    const browser = await playwright.chromium.launch({
      executablePath: execPath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({
      viewport: {width: 1280, height: 800},
      bypassCSP: true,
    });

    const page = await context.newPage();
    const screenshots: string[] = [];
    let finalStatus = 200;

    try {
      const response = await page.goto(pinned.url.toString(), {
        timeout: input.timeoutMs || cfg.browserService.timeoutMs,
        waitUntil: 'domcontentloaded',
      });
      finalStatus = response?.status() ?? 200;

      let stepsExecuted = 0;
      for (const action of parsedActions) {
        stepsExecuted++;
        const actionTimeout = action.type !== 'scroll' && action.type !== 'screenshot' ? (action.timeoutMs || 5000) : 5000;

        const currentHost = new URL(page.url()).hostname.toLowerCase();
        if (currentHost !== startHostname && !currentHost.endsWith(`.${startHostname}`)) {
          throw new BrowserActionsSecurityError(
            `Cross-domain navigation security violation: Action attempted navigation from ${startHostname} to ${currentHost}.`
          );
        }

        if (action.type === 'wait_for_selector') {
          await page.waitForSelector(action.selector, {timeout: actionTimeout});
        } else if (action.type === 'click') {
          await page.click(action.selector, {timeout: actionTimeout});
        } else if (action.type === 'type') {
          await page.type(action.selector, action.text, {timeout: actionTimeout});
        } else if (action.type === 'scroll') {
          await page.evaluate(({x, y}: {x?: number; y?: number}) => {
            window.scrollBy(x || 0, y || 600);
          }, {x: action.x, y: action.y});
        } else if (action.type === 'screenshot') {
          const buf = await page.screenshot({fullPage: action.fullPage ?? false});
          screenshots.push(`data:image/png;base64,${Buffer.from(buf).toString('base64')}`);
        }
      }

      const html = await page.content();
      const extracted = extractFromHtml(html, page.url());

      return {
        executed: true,
        finalUrl: page.url(),
        httpStatus: finalStatus,
        durationMs: Math.round(performance.now() - started),
        markdown: extracted.markdown,
        screenshots,
        stepsExecuted,
      };
    } finally {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  } else {
    // Unit test mock page signature: (page, actions, ssrfOptions, getMemoryMb, screenshotsOut, traceOut, config)
    const page = arg1;
    const actions = arg2 as z.infer<typeof BrowserActionsSchema>;
    const screenshotsOut = arg5 as string[] | undefined;
    const traceOut = arg6 as Array<{type: string; outcome: string; durationMs: number; detail: string}> | undefined;
    const startHostname = typeof arg7 === 'string' && arg7 ? arg7.toLowerCase() : null;

    const assertSameDomain = () => {
      if (!startHostname || typeof page.url !== 'function') return;
      let currentHost: string;
      try {
        currentHost = new URL(page.url()).hostname.toLowerCase();
      } catch {
        return;
      }
      if (currentHost !== startHostname && !currentHost.endsWith(`.${startHostname}`)) {
        throw new BrowserActionsSecurityError(
          `Cross-domain navigation blocked: action moved from ${startHostname} to ${currentHost}.`
        );
      }
    };

    for (const action of actions) {
      assertSameDomain();
      if (action.type === 'click' || action.type === 'type' || action.type === 'wait_for_selector') {
        const sel = action.selector.toLowerCase();
        if (
          sel.includes('password') ||
          sel.includes('passwd') ||
          sel.includes('credit') ||
          sel.includes('card') ||
          sel.includes('ssn') ||
          sel.includes('social-security') ||
          sel.includes('cvv') ||
          sel.includes('pin')
        ) {
          throw new BrowserActionsSecurityError(
            `Security policy violation: Interaction with sensitive input selector "${action.selector}" is blocked.`
          );
        }
      }

      const t0 = performance.now();
      const actionTimeout =
        action.type !== 'scroll' && action.type !== 'screenshot'
          ? Math.min(5000, Math.max(100, action.timeoutMs ?? 5000))
          : 5000;
      const loc =
        action.type !== 'scroll' && action.type !== 'screenshot' && typeof page.locator === 'function'
          ? page.locator(action.selector)?.first?.()
          : null;
      try {
        if (action.type === 'wait_for_selector') {
          if (loc && typeof loc.waitFor === 'function') {
            await loc.waitFor({timeout: actionTimeout});
          } else if (typeof page.waitForSelector === 'function') {
            await page.waitForSelector(action.selector, {timeout: actionTimeout});
          }
          if (traceOut) {
            traceOut.push({
              type: action.type,
              outcome: 'ok',
              durationMs: Math.round(performance.now() - t0),
              detail: `waitFor:${action.selector}:${actionTimeout}`,
            });
          }
        } else if (action.type === 'click') {
          if (loc && typeof loc.click === 'function') {
            await loc.click({timeout: actionTimeout});
          } else if (typeof page.click === 'function') {
            await page.click(action.selector, {timeout: actionTimeout});
          }
          assertSameDomain();
          if (traceOut) {
            traceOut.push({
              type: action.type,
              outcome: 'ok',
              durationMs: Math.round(performance.now() - t0),
              detail: `click:${action.selector}`,
            });
          }
        } else if (action.type === 'type') {
          if (loc && typeof loc.fill === 'function') {
            await loc.fill(action.text, {timeout: actionTimeout});
          } else if (typeof page.fill === 'function') {
            await page.fill(action.selector, action.text);
          } else if (typeof page.type === 'function') {
            await page.type(action.selector, action.text, {timeout: actionTimeout});
          }
          assertSameDomain();
          if (traceOut) {
            traceOut.push({
              type: action.type,
              outcome: 'ok',
              durationMs: Math.round(performance.now() - t0),
              detail: `Typed [REDACTED] into selector "${action.selector}".`,
            });
          }
        } else if (action.type === 'scroll') {
          await page.evaluate(
            ({scrollX, scrollY}: {scrollX: number; scrollY: number}) => {
              window.scrollBy(scrollX, scrollY);
            },
            {scrollX: action.x || 0, scrollY: action.y || 600}
          );
          if (traceOut) {
            traceOut.push({
              type: action.type,
              outcome: 'ok',
              durationMs: Math.round(performance.now() - t0),
              detail: `scrollBy:${action.x || 0},${action.y || 600}`,
            });
          }
        } else if (action.type === 'screenshot') {
          const buf = await page.screenshot({fullPage: action.fullPage});
          const b64 = Buffer.from(buf).toString('base64');
          if (screenshotsOut) screenshotsOut.push(b64);
          if (traceOut) {
            traceOut.push({
              type: action.type,
              outcome: 'ok',
              durationMs: Math.round(performance.now() - t0),
              detail: `screenshot:${Boolean(action.fullPage)}`,
            });
          }
        }
      } catch (err: any) {
        if (traceOut) {
          traceOut.push({
            type: action.type,
            outcome: 'error',
            durationMs: Math.round(performance.now() - t0),
            detail: err?.message || 'Error',
          });
        }
        throw err;
      }
    }
    return {executed: true, screenshots: screenshotsOut || [], actionTrace: traceOut || []};
  }
}
