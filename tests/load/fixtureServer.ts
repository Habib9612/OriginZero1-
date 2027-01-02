/**
 * Tiny local static HTML fixture server for load testing.
 * Ensures retrieval load tests NEVER touch the external internet.
 */
import http from 'node:http';
import type {AddressInfo} from 'node:net';

const FIXTURE_PAGES = new Map<string, string>([
  [
    '/article-1',
    `<!doctype html><html lang="en"><head><title>OriginZero Load Test Fixture 1</title></head>
     <body><main><h1>OriginZero Retrieval Benchmark</h1>
     <p>This static document is served strictly from localhost for repeatable load testing without external network egress.</p>
     <p>Paragraph two contains structured prose describing caching tiers, GHOST memory lookups, and LITE extraction throughput.</p>
     </main></body></html>`,
  ],
  [
    '/article-2',
    `<!doctype html><html lang="en"><head><title>OriginZero Load Test Fixture 2</title></head>
     <body><main><h1>Hybrid Search Evaluation</h1>
     <p>Knowledge spaces combine keyword BM25-style ranking with vector similarity when embeddings are configured.</p>
     <p>Multi-tenant queries remain isolated strictly by tenant_id across SQLite and PostgreSQL backends.</p>
     </main></body></html>`,
  ],
]);

export async function startFixtureServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    const body =
      FIXTURE_PAGES.get(pathname) ??
      `<!doctype html><html lang="en"><head><title>Fixture ${pathname}</title></head>
       <body><main><h1>Fixture Document ${pathname}</h1>
       <p>Synthetic deterministic HTML content generated locally for OriginZero load testing.</p>
       </main></body></html>`;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    });
    res.end(body);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
