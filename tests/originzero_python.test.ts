import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import {PythonServiceClient} from '../server/python/pythonClient.ts';

let mockPyServer: http.Server;
let mockPyPort = 0;
let lastReceivedBody: Record<string, unknown> | null = null;
let nextMode: 'success' | 'empty_error' | 'upstream_403' = 'success';

before(async () => {
  mockPyServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'originzero-python-engine',
          mode: 'pure_html_extraction',
          egress_enabled: false,
          engines: ['trafilatura'],
        })
      );
      return;
    }
    if (urlPath === '/v1/extract') {
      res.writeHead(410, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({detail: 'Direct URL fetching is disabled.'}));
      return;
    }
    if (urlPath === '/v1/extract-html') {
      const token = req.headers['x-originzero-python-token'];
      if (token !== 'secret-test-token') {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({detail: 'Unauthorized'}));
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastReceivedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, {'Content-Type': 'application/json'});
        if (nextMode === 'empty_error') {
          res.end(
            JSON.stringify({
              status: 'error',
              engine: 'trafilatura',
              url: lastReceivedBody?.url,
              title: '',
              content: '',
              format: 'markdown',
              metadata: {error: 'empty_html', word_count: 0, quality_score: 0},
              latency_ms: 2,
            })
          );
          return;
        }
        if (nextMode === 'upstream_403') {
          res.end(
            JSON.stringify({
              status: 'error',
              engine: 'none',
              url: lastReceivedBody?.url,
              title: 'Error',
              content: 'Upstream error HTTP 403',
              format: 'markdown',
              metadata: {http_status: 403},
              latency_ms: 5,
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            status: 'success',
            engine: 'trafilatura',
            url: lastReceivedBody?.url || 'https://example.com/test',
            title: 'Python Extracted Title',
            content: '# Python Extracted Title\n\nHigh-quality content extracted via Trafilatura in Python.',
            format: 'markdown',
            metadata: {
              author: 'OriginZero Python Team',
              description: 'Clean summary',
              language: 'en',
              quality_score: 92,
            },
            latency_ms: 18,
          })
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    mockPyServer.listen(0, '127.0.0.1', () => {
      mockPyPort = (mockPyServer.address() as AddressInfo).port;
      resolve();
    });
  });
});

after(async () => {
  delete process.env.PYTHON_SERVICE_URL;
  delete process.env.PYTHON_SERVICE_TOKEN;
  delete process.env.PYTHON_SERVICE_ENABLED;
  mockPyServer.closeAllConnections?.();
  await new Promise<void>((resolve) => mockPyServer.close(() => resolve()));
});

test('PythonServiceClient fails closed when enabled without PYTHON_SERVICE_TOKEN', async () => {
  const client = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: '',
    enabled: true,
  });
  assert.equal(client.isConfiguredAndEnabled(), false);
  assert.equal(client.getStatus().lastFailureKind, 'auth_unconfigured');
  assert.equal(await client.checkHealth(true), false);
  assert.equal(await client.extractHtml('<p>hello</p>', 'https://example.com'), null);
});

test('PythonServiceClient disables direct URL extract() to enforce Node-only egress', async () => {
  const client = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: 'secret-test-token',
    enabled: true,
  });
  const res = await client.extract('https://example.com/test');
  assert.equal(res, null);
  assert.equal(client.getStatus().lastFailureKind, 'egress_disabled');
});

test('PythonServiceClient submits pre-fetched HTML to /v1/extract-html and converts to LiteExtraction', async () => {
  nextMode = 'success';
  lastReceivedBody = null;
  const client = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: 'secret-test-token',
    enabled: true,
  });
  assert.equal(await client.checkHealth(true), true);
  assert.deepEqual(client.getStatus().availableEngines, ['trafilatura']);

  const html = '<html><head><title>T</title></head><body><article><p>Body text</p></article></body></html>';
  const result = await client.extractHtml(html, 'https://example.com/test', {engine: 'trafilatura'});
  assert.notEqual(result, null);
  assert.equal(result?.success, true);
  assert.equal(result?.status, 'success');
  assert.equal(result?.engine, 'trafilatura');
  assert.equal(result?.title, 'Python Extracted Title');
  const captured = lastReceivedBody as Record<string, unknown> | null;
  assert.equal(captured?.html, html);

  const liteExt = client.convertToLiteExtraction(result!, html.length);
  assert.equal(liteExt.title, 'Python Extracted Title');
  assert.equal(liteExt.description, 'Clean summary');
  assert.equal(liteExt.language, 'en');
  assert.equal(liteExt.headingCount, 1);
  assert.equal(liteExt.emptyResponse, false);
  assert.equal(liteExt.structuredJson.pythonEngine, 'trafilatura');
});

test('PythonServiceClient accurately maps status:error and upstream HTTP status without forging success', async () => {
  const client = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: 'secret-test-token',
    enabled: true,
  });

  nextMode = 'upstream_403';
  const restricted = await client.extractHtml('<html>403</html>', 'https://example.com/private');
  assert.notEqual(restricted, null);
  assert.equal(restricted?.success, false);
  assert.equal(restricted?.status, 'error');
  assert.equal(restricted?.httpStatus, 403);
  assert.equal(restricted?.content, '');
  // Application-level error should not falsely trip health status to unhealthy
  assert.equal(client.getStatus().healthy, true);

  nextMode = 'empty_error';
  const empty = await client.extractHtml('   ', 'https://example.com/empty');
  assert.notEqual(empty, null);
  assert.equal(empty?.success, false);
  const liteEmpty = client.convertToLiteExtraction(empty!);
  assert.equal(liteEmpty.wordCount, 0);
  assert.equal(liteEmpty.headingCount, 0);
  assert.equal(liteEmpty.emptyResponse, true);
});

test('PythonServiceClient enforces max HTML byte cap before sending over IPC', async () => {
  const client = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: 'secret-test-token',
    enabled: true,
    maxHtmlBytes: 128,
  });
  const bigHtml = '<html>' + 'x'.repeat(256) + '</html>';
  const res = await client.extractHtml(bigHtml, 'https://example.com/big');
  assert.equal(res, null);
  assert.equal(client.getStatus().lastFailureKind, 'payload_too_large');
});

test('PythonServiceClient fails gracefully when unreachable or given invalid token', async () => {
  const deadClient = new PythonServiceClient({
    serviceUrl: 'http://127.0.0.1:59996',
    token: 'secret-test-token',
    enabled: true,
  });
  assert.equal(await deadClient.checkHealth(true), false);
  assert.equal(await deadClient.extractHtml('<p>hi</p>', 'https://example.com'), null);

  const badAuthClient = new PythonServiceClient({
    serviceUrl: `http://127.0.0.1:${mockPyPort}`,
    token: 'wrong-token',
    enabled: true,
  });
  assert.equal(await badAuthClient.extractHtml('<p>hi</p>', 'https://example.com'), null);
  assert.equal(badAuthClient.getStatus().healthy, false);
});
