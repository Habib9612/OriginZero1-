import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDiscoveryAllowlist,
  discoverLocalModelServers,
  type SafeProbeFetch,
} from '../server/model-intelligence/models/discovery.ts';
import {ModelGatewayError} from '../server/model-intelligence/models/types.ts';

function makeJsonStream(obj: unknown): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

test('Model Discovery: allowlist-only, endpointGuard enforcement, flag short-circuit, timeout, and response shape', async (t) => {
  await t.test('1. Short-circuits without probing when ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS is false', async () => {
    let probeCalls = 0;
    const mockFetch: SafeProbeFetch = async () => {
      probeCalls += 1;
      throw new Error('Should not be called');
    };

    const res = await discoverLocalModelServers({
      env: {ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'false'},
      probeFetch: mockFetch,
    });
    assert.equal(res.discoveryEnabled, false);
    assert.deepEqual(res.servers, []);
    assert.equal(probeCalls, 0);
  });

  await t.test('2. Probes only the fixed allowlist (Ollama, LM Studio, vLLM, llama.cpp + env sidecars)', async () => {
    const probedUrls: string[] = [];
    const mockFetch: SafeProbeFetch = async (input) => {
      probedUrls.push(input.url);
      if (input.url === 'http://127.0.0.1:11434/api/tags') {
        return {
          response: {
            ok: true,
            status: 200,
            body: makeJsonStream({
              models: [
                {name: 'llama3.2:latest', size: 2019393189, modified_at: '2026-12-01T10:00:00Z'},
                {name: 'qwen2.5:7b', size: 4683087332, modified_at: '2026-12-02T12:00:00Z'},
              ],
            }),
          } as any,
          cleanup: () => {},
        };
      }
      if (input.url === 'http://127.0.0.1:1234/v1/models') {
        return {
          response: {
            ok: true,
            status: 200,
            body: makeJsonStream({data: [{id: 'lmstudio-community/llama-3'}]}),
          } as any,
          cleanup: () => {},
        };
      }
      throw new ModelGatewayError('Connection refused', 502, 'PROVIDER_UNREACHABLE');
    };

    const res = await discoverLocalModelServers({
      env: {
        ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true',
        LLAMAFACTORY_URL: 'http://127.0.0.1:8001',
        LITELLM_PROXY_URL: 'http://127.0.0.1:4000',
      },
      probeFetch: mockFetch,
    });

    assert.equal(res.discoveryEnabled, true);
    assert.deepEqual(probedUrls.sort(), [
      'http://127.0.0.1:11434/api/tags',
      'http://127.0.0.1:1234/v1/models',
      'http://127.0.0.1:4000/v1/models',
      'http://127.0.0.1:8000/v1/models',
      'http://127.0.0.1:8001/v1/models',
      'http://127.0.0.1:8080/v1/models',
    ]);

    const ollama = res.servers.find((s) => s.displayName === 'Ollama')!;
    assert.equal(ollama.providerId, 'ollama');
    assert.equal(ollama.reachable, true);
    assert.equal(ollama.suggestedAuth, 'none');
    assert.equal(ollama.models.length, 2);
    assert.deepEqual(ollama.models[0], {
      id: 'llama3.2:latest',
      sizeBytes: 2019393189,
      modifiedAt: '2026-12-01T10:00:00Z',
    });
    assert.equal(ollama.notes, '2 models installed');

    const lmStudio = res.servers.find((s) => s.displayName === 'LM Studio')!;
    assert.equal(lmStudio.providerId, 'openai_compatible');
    assert.equal(lmStudio.reachable, true);
    assert.equal(lmStudio.suggestedAuth, 'optional_bearer');
    assert.deepEqual(lmStudio.models, [{id: 'lmstudio-community/llama-3'}]);
    assert.equal(lmStudio.notes, '1 model installed');

    const vllm = res.servers.find((s) => s.displayName === 'vLLM')!;
    assert.equal(vllm.reachable, false);
    assert.deepEqual(vllm.models, []);
  });

  await t.test('3. Enforces endpointGuard before calling probeFetch (blocks metadata / SSRF)', async () => {
    let fetchInvoked = 0;
    const validateSpy = async (_provider: string, url: string) => {
      if (url.includes('11434')) {
        throw new ModelGatewayError('Blocked by endpointGuard', 403, 'SSRF_BLOCKED');
      }
      return {url: new URL(url)};
    };
    const mockFetch: SafeProbeFetch = async (input) => {
      fetchInvoked += 1;
      assert.equal(input.url.includes('11434'), false, 'Blocked URL must never reach fetch');
      return {
        response: {ok: true, status: 200, body: makeJsonStream({data: []})} as any,
        cleanup: () => {},
      };
    };

    const res = await discoverLocalModelServers({
      env: {ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true'},
      validateEndpoint: validateSpy as any,
      probeFetch: mockFetch,
    });
    const ollama = res.servers.find((s) => s.displayName === 'Ollama')!;
    assert.equal(ollama.reachable, false);
    assert.match(ollama.notes ?? '', /Blocked by endpointGuard/);
    assert.equal(fetchInvoked, 3);
  });

  await t.test('4. Passes 3s max timeout and gracefully handles probe timeouts', async () => {
    const seenTimeouts: number[] = [];
    const mockFetch: SafeProbeFetch = async (input) => {
      seenTimeouts.push(input.timeoutMs ?? -1);
      throw new ModelGatewayError('Model request timed out.', 504, 'PROVIDER_TIMEOUT');
    };

    const res = await discoverLocalModelServers({
      env: {ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true'},
      timeoutMs: 99_999, // capped at 3000ms
      probeFetch: mockFetch,
    });

    assert.equal(res.servers.length, buildDiscoveryAllowlist({}).length);
    assert.ok(seenTimeouts.every((ms) => ms === 3_000));
    assert.ok(res.servers.every((s) => s.reachable === false && /timed out/i.test(s.notes ?? '')));
  });
});
