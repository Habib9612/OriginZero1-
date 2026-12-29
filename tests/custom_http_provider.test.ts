import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  CustomHttpProvider,
  extractByDotPath,
  PROVIDER_CATALOG,
  renderCustomHttpTemplate,
  validateCustomHttpConfig,
} from '../server/model-intelligence/models/providers.ts';
import {ModelGatewayError} from '../server/model-intelligence/models/types.ts';

test('Custom HTTP Provider: catalog, template rendering, dot-path extraction, guard, auth, and timeout', async (t) => {
  await t.test('1. custom_http entry exists in PROVIDER_CATALOG with exact contract', () => {
    const entry = PROVIDER_CATALOG.find((p) => p.id === 'custom_http');
    assert.ok(entry, 'Expected custom_http in PROVIDER_CATALOG');
    assert.equal(entry!.displayName, 'Custom HTTP Endpoint');
    assert.equal(entry!.implemented, true);
    assert.equal(entry!.requiresApiKey, false);
    assert.equal(entry!.requiresEndpointUrl, true);
    assert.equal(entry!.authHeaderType, 'optional_bearer');
    assert.equal(entry!.supportsStreaming, false);
    assert.equal(entry!.supportsToolCalling, 'unknown');
  });

  await t.test('2. Template rendering safely escapes prompt and validates config', () => {
    const rendered = renderCustomHttpTemplate(
      '{"input": "{{prompt}}", "max_tokens": 128}',
      'Hello "world"\nline 2\\slash'
    );
    const parsed = JSON.parse(rendered) as {input: string; max_tokens: number};
    assert.equal(parsed.input, 'Hello "world"\nline 2\\slash');
    assert.equal(parsed.max_tokens, 128);

    assert.equal(
      validateCustomHttpConfig({requestTemplate: '{"input": "no-placeholder"}', responsePath: 'text'})
        .valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({requestTemplate: '{"input": "{{prompt}}"}', responsePath: '  '}).valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"input": "{{prompt}}"}',
        responsePath: 'text',
        method: 'GET' as any,
      }).valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"input": "{{prompt}}"}',
        responsePath: 'output.text',
        headers: {Host: 'evil.example'},
      }).valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"input": "{{prompt}}"}',
        responsePath: 'output.text',
        headers: {'X-Team': 'platform'},
      }).valid,
      true
    );
  });

  await t.test('3. extractByDotPath handles nested objects/arrays and rejects missing/prototype paths', () => {
    assert.equal(
      extractByDotPath({output: {text: 'Nested reply'}}, 'output.text'),
      'Nested reply'
    );
    assert.equal(
      extractByDotPath({choices: [{message: {content: 'Compat reply'}}]}, 'choices.0.message.content'),
      'Compat reply'
    );
    assert.throws(
      () => extractByDotPath({output: {}}, 'output.missing'),
      (err: unknown) => err instanceof ModelGatewayError && err.code === 'RESPONSE_PATH_NOT_FOUND'
    );
    assert.throws(
      () => extractByDotPath({choices: []}, 'choices.0.message.content'),
      (err: unknown) => err instanceof ModelGatewayError && err.code === 'RESPONSE_PATH_NOT_FOUND'
    );
    assert.throws(
      () => extractByDotPath({}, '__proto__.polluted'),
      (err: unknown) => err instanceof ModelGatewayError && err.code === 'INVALID_RESPONSE_PATH'
    );
  });

  await t.test('4. Enforces endpointGuard (blocks HTTP loopback when local endpoints disabled)', async () => {
    const prev = process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;
    process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = 'false';
    try {
      const provider = new CustomHttpProvider();
      await assert.rejects(
        () =>
          provider.complete({
            modelName: 'local-flask',
            endpointUrl: 'http://127.0.0.1:5000/predict',
            messages: [{role: 'user', content: 'hi'}],
            customHttp: {
              requestTemplate: '{"prompt": "{{prompt}}"}',
              responsePath: 'response',
            },
          }),
        (err: unknown) => err instanceof ModelGatewayError && (err.statusCode === 400 || err.statusCode === 403)
      );
    } finally {
      if (prev === undefined) delete process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;
      else process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = prev;
    }
  });

  await t.test('5. Live POST roundtrip: auth header, custom headers, testConnection preview, and timeout', async () => {
    let lastMethod = '';
    let lastAuth = '';
    let lastCustomHeader = '';
    let lastBody: any = null;
    let delayMs = 0;

    const server = http.createServer((req, res) => {
      lastMethod = req.method || '';
      lastAuth = String(req.headers.authorization || '');
      lastCustomHeader = String(req.headers['x-custom-model'] || '');
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk.toString();
      });
      req.on('end', () => {
        lastBody = raw ? JSON.parse(raw) : null;
        setTimeout(() => {
          res.writeHead(200, {'content-type': 'application/json'});
          res.end(
            JSON.stringify({
              output: {text: `Answer for: ${lastBody?.input ?? ''}`},
            })
          );
        }, delayMs);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as {port: number}).port;
    const url = `http://127.0.0.1:${port}/predict`;

    try {
      const provider = new CustomHttpProvider({allowLocalEndpoints: true});
      const cfg = {
        requestTemplate: '{"input": "{{prompt}}", "max_tokens": 64}',
        responsePath: 'output.text',
        headers: {'X-Custom-Model': 'flask-v1'},
        method: 'POST' as const,
      };

      const res = await provider.complete({
        modelName: 'my-flask-model',
        endpointUrl: url,
        apiKey: 'secret_tok_123',
        messages: [{role: 'user', content: 'Hello OriginZero'}],
        customHttp: cfg,
      });

      assert.equal(lastMethod, 'POST');
      assert.equal(lastAuth, 'Bearer secret_tok_123');
      assert.equal(lastCustomHeader, 'flask-v1');
      assert.deepEqual(lastBody, {input: 'Hello OriginZero', max_tokens: 64});
      assert.equal(res.provider, 'custom_http');
      assert.equal(res.content, 'Answer for: Hello OriginZero');
      assert.ok(res.latencyMs >= 0);

      const testRes = await provider.testConnection({
        modelName: 'my-flask-model',
        endpointUrl: url,
        apiKey: 'secret_tok_123',
        customHttp: cfg,
      });
      assert.equal(testRes.ok, true);
      assert.equal(testRes.preview, 'Answer for: ping');
      assert.ok(testRes.latencyMs >= 0);

      // Timeout enforcement
      delayMs = 1200;
      await assert.rejects(
        () =>
          provider.complete({
            modelName: 'my-flask-model',
            endpointUrl: url,
            messages: [{role: 'user', content: 'slow'}],
            timeoutMs: 500,
            customHttp: cfg,
          }),
        (err: unknown) => err instanceof ModelGatewayError && err.code === 'PROVIDER_TIMEOUT'
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
