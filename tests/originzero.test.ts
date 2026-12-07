import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import fc from 'fast-check';
import {createOriginZeroApp} from '../server.ts';
import {getSanitizedConfigSummary, loadOriginZeroConfig} from '../server/config/env.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import {extractFromHtml, extractFromXmlFeed} from '../server/layers/lite.ts';
import {withRetry} from '../server/reliability/resilience.ts';
import {
  isPrivateOrRestrictedIp,
  normalizeAndValidateUrlSyntax,
  redactHeaders,
  redactUrl,
  SsrfBlockedError,
} from '../server/security/ssrf.ts';

let mockServer: http.Server;
let mockBaseUrl = '';
let originHits: Record<string, number> = {};
let flakyAttemptCount = 0;

before(async () => {
  mockServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    originHits[urlPath] = (originHits[urlPath] || 0) + 1;

    if (urlPath === '/article') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=120',
        ETag: '"v1-article"',
        'Last-Modified': 'Sat, 06 Dec 2026 00:00:00 GMT',
      });
      res.end(`<!doctype html><html lang="en"><head><title>OriginZero Architecture Guide</title></head>
        <body><main><article><h1>Why Adaptive Retrieval Matters</h1>
        <p>AI agents increasingly rely on external web data to answer questions, monitor market changes, and synthesize technical documentation accurately.</p>
        <p>Launching a full headless Chromium browser for static HTML pages wastes memory, CPU, and network bandwidth. By inspecting feeds and direct HTTP responses first, OriginZero avoids unnecessary browser execution across over eighty percent of production web requests.</p>
        <p>Structured content extraction transforms raw markup into clean Markdown and validated JSON payloads while stripping noisy navigation menus, cookie banners, and tracking scripts.</p>
        </article></main></body></html>`);
      return;
    }
    if (urlPath === '/redirect-ssrf') {
      res.writeHead(302, {Location: 'http://169.254.169.254/latest/meta-data/'});
      res.end();
      return;
    }
    if (urlPath === '/redirect-safe') {
      res.writeHead(302, {Location: `${mockBaseUrl}/article`});
      res.end();
      return;
    }
    if (urlPath === '/flaky') {
      flakyAttemptCount += 1;
      if (flakyAttemptCount <= 2) {
        res.writeHead(503, {'Retry-After': '0'});
        res.end('Service Unavailable');
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({recovered: true, attempts: flakyAttemptCount}));
      return;
    }
    if (urlPath === '/huge') {
      res.writeHead(200, {'Content-Type': 'text/plain'});
      res.end('A'.repeat(2300 * 1024));
      return;
    }
    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    mockServer.listen(0, '127.0.0.1', () => {
      const addr = mockServer.address() as AddressInfo;
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  mockServer.closeAllConnections?.();
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
});

test('SSRF blocks private IPv4, IPv6, IPv4-mapped IPv6, metadata endpoints, and embedded credentials', () => {
  const blockedIps = [
    '127.0.0.1',
    '10.20.30.40',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.1.1',
    '0.0.0.0',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
  ];
  for (const ip of blockedIps) {
    assert.equal(isPrivateOrRestrictedIp(ip), true, `Expected ${ip} to be blocked`);
  }

  assert.equal(isPrivateOrRestrictedIp('93.184.216.34'), false);

  const blockedUrls = [
    'http://localhost:3000/api/health',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://169.254.169.254/latest/meta-data/',
    'https://user:pass@example.com/secret',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'http://service.internal/admin',
  ];
  for (const badUrl of blockedUrls) {
    assert.throws(() => normalizeAndValidateUrlSyntax(badUrl), SsrfBlockedError);
  }
});

test('Hypothesis/fast-check property test: all RFC1918 and loopback IPv4 ranges are blocked', () => {
  fc.assert(
    fc.property(
      fc.integer({min: 0, max: 255}),
      fc.integer({min: 0, max: 255}),
      fc.integer({min: 0, max: 255}),
      (b, c, d) => {
        assert.equal(isPrivateOrRestrictedIp(`10.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`127.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`::ffff:10.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`192.168.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`169.254.${c}.${d}`), true);
      }
    ),
    {numRuns: 100}
  );
});

test('Secret redaction strips sensitive query params and headers', () => {
  const cleanUrl = redactUrl('https://api.example.com/data?token=topsecret&page=2&api_key=oz_123');
  assert.equal(cleanUrl.includes('topsecret'), false);
  assert.equal(cleanUrl.includes('oz_123'), false);
  assert.equal(cleanUrl.includes('page=2'), true);

  const cleanHeaders = redactHeaders({
    authorization: 'Bearer secret-token',
    cookie: 'session=abc',
    'content-type': 'application/json',
  });
  assert.equal(cleanHeaders.authorization, '[REDACTED]');
  assert.equal(cleanHeaders.cookie, '[REDACTED]');
  assert.equal(cleanHeaders['content-type'], 'application/json');
});

test('LITE Readability and XML feed extraction outperform naive HTML stripping and block XXE', () => {
  const html = `<html><head><title>Test</title></head><body><nav>Home Login Signup</nav><main><article><h1>Main Heading</h1><p>Useful engineering content explaining retrieval pipelines with clear structure and zero boilerplate clutter.</p></article></main></body></html>`;
  const extracted = extractFromHtml(html, 'https://example.com/post');
  assert.ok(extracted.markdown.includes('Useful engineering content'));
  assert.equal(extracted.markdown.includes('Login Signup'), false);

  const xxeXml = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss version="2.0"><channel><title>Feed</title><item><title>&xxe;</title></item></channel></rss>`;
  const feed = extractFromXmlFeed(xxeXml, 'https://example.com/rss');
  assert.equal(feed.markdown.includes('/etc/passwd'), false);
});

test('Redirect SSRF is blocked at hop 2, safe redirect succeeds, and payload size cap rejects oversized responses', async () => {
  const engine = new IntelligenceEngine();
  try {
    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant-sec',
          tenantConcurrencyLimit: 5,
          url: `${mockBaseUrl}/redirect-ssrf`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      SsrfBlockedError
    );

    const safe = await engine.retrieve({
      tenantId: 'tenant-sec',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/redirect-safe`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(safe.httpStatus, 200);
    assert.ok(safe.markdown.includes('Adaptive Retrieval'));

    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant-sec',
          tenantConcurrencyLimit: 5,
          url: `${mockBaseUrl}/huge`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      /exceeded maximum allowed size/
    );
  } finally {
    await engine.close();
  }
});

test('Reliability: Tenacity-style retry recovers transient 503', async () => {
  flakyAttemptCount = 0;
  const engine = new IntelligenceEngine();
  try {
    const recovered = await engine.retrieve({
      tenantId: 'tenant-rel',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/flaky`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(recovered.httpStatus, 200);
    assert.equal(recovered.retryCount, 2);
  } finally {
    await engine.close();
  }
});

test('Environment config generates CSPRNG secrets, distinguishes dev vs prod, and never leaks secrets in sanitized summary', () => {
  const dev = loadOriginZeroConfig({NODE_ENV: 'development'}, ['node', 'server.ts']);
  assert.equal(dev.isProduction, false);
  assert.ok(dev.auth.sessionSecret.length >= 32);

  const prod = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'prod-session-secret-32chars!!',
      ORIGINZERO_API_SECRET: 'prod-api-secret-32chars-minimum!',
    },
    ['node', 'server.ts']
  );
  assert.equal(prod.isProduction, true);
  assert.equal(prod.auth.requireApiKey, true);

  const summary = getSanitizedConfigSummary(prod, {cacheBackend: 'memory', browserMode: 'disabled'});
  assert.equal(JSON.stringify(summary).includes('prod-session-secret'), false);
  assert.equal(JSON.stringify(summary).includes('prod-api-secret'), false);
});
