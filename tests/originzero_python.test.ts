import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {createOriginZeroApp} from '../server.ts';

let mockPyServer: http.Server;
let mockPyPort = 0;

before(async () => {
  mockPyServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', service: 'originzero-python-engine', engines: ['trafilatura']}));
      return;
    }
    if (urlPath === '/v1/extract') {
      const token = req.headers['x-originzero-python-token'];
      if (token !== 'secret-test-token') {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({detail: 'Unauthorized'}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          status: 'success',
          engine: 'trafilatura',
          url: 'https://example.com/test',
          title: 'Python Extracted Title',
          content: '# Python Extracted Title\n\nHigh-quality content extracted via Trafilatura in Python.',
          format: 'markdown',
          metadata: {author: 'OriginZero Python Team', quality_score: 92},
          latency_ms: 18,
        })
      );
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
  mockPyServer.closeAllConnections?.();
  await new Promise<void>((resolve) => mockPyServer.close(() => resolve()));
});

test('PythonServiceClient checks health, authenticates with token, extracts markdown, and converts to LiteExtraction', async () => {
  process.env.PYTHON_SERVICE_URL = `http://127.0.0.1:${mockPyPort}`;
  process.env.PYTHON_SERVICE_TOKEN = 'secret-test-token';
  process.env.PYTHON_SERVICE_ENABLED = 'true';

  const client = new PythonServiceClient();
  const healthy = await client.checkHealth(true);
  assert.equal(healthy, true);

  const result = await client.extract('https://example.com/test', {engine: 'trafilatura'});
  assert.notEqual(result, null);
  assert.equal(result?.success, true);
  assert.equal(result?.engine, 'trafilatura');
  assert.equal(result?.title, 'Python Extracted Title');
  assert.ok(result?.content.includes('High-quality content'));

  const liteExt = client.convertToLiteExtraction(result!);
  assert.equal(liteExt.title, 'Python Extracted Title');
  assert.equal(liteExt.structuredJson.pythonEngine, 'trafilatura');
});

test('PythonServiceClient fails gracefully when service is unreachable or unauthenticated', async () => {
  process.env.PYTHON_SERVICE_URL = 'http://127.0.0.1:59996'; // dead port
  process.env.PYTHON_SERVICE_TOKEN = 'wrong-token';

  const client = new PythonServiceClient();
  const healthy = await client.checkHealth(true);
  assert.equal(healthy, false);

  const res = await client.extract('https://example.com');
  assert.equal(res, null);
});
