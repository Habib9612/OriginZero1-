/**
 * End-to-end API + MCP surface check against an in-process production-mode app.
 * Usage: node scripts/e2e-api-check.ts   (needs outbound HTTPS to example.com)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type {AddressInfo} from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-e2e-'));
const secret = () => crypto.randomBytes(32).toString('hex');
const ADMIN_KEY = secret();
Object.assign(process.env, {
  NODE_ENV: 'production',
  ORIGINZERO_SESSION_SECRET: secret(),
  ORIGINZERO_API_SECRET: secret(),
  ORIGINZERO_ADMIN_KEY: ADMIN_KEY,
  ORIGINZERO_DB_PATH: path.join(tmp, 'oz.db'),
  ORIGINZERO_SQLITE_PATH: path.join(tmp, 'oz.db'),
});

process.chdir(tmp);
const {createOriginZeroApp} = await import('../server.ts');
const tokens: Array<{purpose: string; token: string; email: string}> = [];
const created = await createOriginZeroApp({
  skipVite: true,
  enableRegistryScheduler: false,
  onDispatchAuthToken: (p) => tokens.push(p),
});
const server = http.createServer(created.app);
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${name} ${detail}`);
  }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
}

type Opts = {method?: string; body?: unknown; headers?: Record<string, string>};
async function call(p: string, o: Opts = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method: o.method ?? (o.body ? 'POST' : 'GET'),
    headers: {'content-type': 'application/json', ...(o.headers ?? {})},
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return {status: res.status, json, text, headers: res.headers};
}
const expect = async (name: string, p: string, status: number, o: Opts = {}) => {
  const r = await call(p, o);
  check(`${o.method ?? (o.body ? 'POST' : 'GET')} ${p} -> ${status}  (${name})`, r.status === status, `got ${r.status} ${r.text.slice(0, 200)}`);
  return r;
};

try {
  // ---------- public / unauthenticated ----------
  const health = await expect('health', '/api/health', 200);
  check('health reports production + admin configured', health.json?.environment === 'production' && health.json?.auth?.adminConfigured === true);
  await expect('db health requires auth', '/api/db/health', 401);
  await expect('retrieve requires auth', '/api/retrieve', 401, {body: {url: 'https://example.com'}});
  await expect('preview disabled', '/api/auth/session', 403, {body: {}});
  await expect('history requires auth', '/api/history', 401);
  await expect('usage requires auth', '/api/usage', 401);
  await expect('overview requires auth', '/api/overview', 401);
  await expect('research disabled', '/api/research', 404, {body: {question: 'abc', urls: ['https://example.com']}});
  await expect('waitlist', '/api/waitlist', 201, {body: {email: `wl-${Date.now()}@example.com`, workload: 'agents', volume: '10k'}});

  // ---------- admin ----------
  const admin = {Authorization: `Bearer ${ADMIN_KEY}`};
  await expect('admin rejects bad key', '/api/keys', 401, {body: {label: 'x'}, headers: {Authorization: 'Bearer nope'}});
  await expect('db backup (admin)', '/api/db/backup', 200, {body: {}, headers: admin});
  await expect('db health (admin)', '/api/db/health', 200, {headers: admin});
  await expect('cache stats (admin)', '/api/cache/stats', 200, {headers: admin});
  await expect('metrics (admin)', '/api/metrics', 200, {headers: admin});
  await expect('email status (admin)', '/api/email/status', 200, {headers: admin});

  // ---------- customer signup -> verify -> session ----------
  const email = `e2e-${Date.now()}@example.com`;
  const password = 'Sup3r-secret-pass';
  const reg = await expect('register', '/api/auth/register', 201, {body: {name: 'E2E User', email, password, organizationName: 'E2E Org'}});
  let cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
  let csrf: string = reg.json?.csrfToken;
  const sess = () => ({Cookie: cookie, 'X-CSRF-Token': csrf});
  await expect('me', '/api/auth/me', 200, {headers: sess()});
  await expect('unverified cannot mint key', '/api/keys', 403, {body: {label: 'blocked'}, headers: sess()});
  await expect('csrf required', '/api/projects', 403, {body: {name: 'NoCsrf'}, headers: {Cookie: cookie}});
  const verifyTok = tokens.find((t) => t.email === email && t.purpose === 'email_verification');
  check('verification token dispatched', Boolean(verifyTok));
  await expect('verify email', '/api/auth/verify-email', 200, {body: {token: verifyTok?.token}});
  await expect('verify token single-use', '/api/auth/verify-email', 400, {body: {token: verifyTok?.token}});
  await expect('logout', '/api/auth/logout', 200, {body: {}, headers: sess()});
  await expect('bad login', '/api/auth/login', 401, {body: {email, password: 'wrong-password'}});
  const login = await expect('login', '/api/auth/login', 200, {body: {email, password}});
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  csrf = login.json?.csrfToken;
  const sc = login.headers.get('set-cookie') || '';
  check('session cookie HttpOnly + SameSite', /HttpOnly/i.test(sc) && /SameSite/i.test(sc), sc);

  // ---------- dashboard data endpoints ----------
  const proj = await expect('create project', '/api/projects', 201, {body: {name: 'E2E Project'}, headers: sess()});
  const projectId: string | undefined = proj.json?.project?.projectId ?? proj.json?.projectId;
  check('project id returned', Boolean(projectId), proj.text.slice(0, 200));
  await expect('list projects', '/api/projects', 200, {headers: sess()});
  if (projectId) await expect('update project', `/api/projects/${projectId}`, 200, {method: 'PATCH', body: {name: 'E2E Project 2'}, headers: sess()});
  const key = await expect('mint key', '/api/keys', 201, {body: {label: 'E2E key'}, headers: sess()});
  const apiKey: string = key.json?.apiKey ?? key.json?.key?.apiKey;
  check('api key returned', typeof apiKey === 'string' && apiKey.length > 20, key.text.slice(0, 200));
  await expect('list keys', '/api/keys', 200, {headers: sess()});
  for (const p of ['/api/overview', '/api/usage', '/api/history', '/api/requests', '/api/analytics', '/api/settings', '/api/billing/summary', '/api/mcp/status', '/api/benchmarks/history', '/api/benchmarks/dataset', '/api/registry/domains', '/api/registry/shadow-metrics']) {
    await expect('dashboard data', p, 200, {headers: sess()});
  }
  await expect('update settings', '/api/settings', 200, {method: 'PATCH', body: {name: 'E2E User 2'}, headers: sess()});
  await expect('feedback', '/api/feedback', 201, {body: {category: 'feature', message: 'E2E feedback message'}, headers: sess()});

  // ---------- API key retrieval ----------
  const bearer = {Authorization: `Bearer ${apiKey}`};
  const ret = await expect('retrieve via Bearer', '/api/retrieve', 200, {body: {url: 'https://example.com', policy: 'balanced'}, headers: bearer});
  check('retrieve content', ret.json?.httpStatus === 200 && /Example Domain/.test(ret.json?.markdown ?? ''), ret.text.slice(0, 200));
  const requestId: string | undefined = ret.json?.requestId;
  await expect('retrieve via X-API-Key', '/api/retrieve', 200, {body: {url: 'https://example.com'}, headers: {'X-API-Key': apiKey}});
  await expect('SSRF metadata blocked', '/api/retrieve', 400, {body: {url: 'http://169.254.169.254/latest/meta-data/'}, headers: bearer});
  await expect('SSRF localhost blocked', '/api/retrieve', 400, {body: {url: 'http://127.0.0.1:22/'}, headers: bearer});
  await expect('history via key', '/api/history', 200, {headers: bearer});
  if (requestId) await expect('request detail (session)', `/api/requests/${requestId}`, 200, {headers: sess()});
  await expect('registry recommend', '/api/registry/recommend', 200, {body: {url: 'https://example.com'}, headers: bearer});
  await expect('registry domain', '/api/registry/domain/example.com', 200, {headers: bearer});
  await expect('mcp test (session)', '/api/mcp/test', 200, {body: {toolName: 'retrieve_url', arguments: {url: 'https://example.com'}}, headers: sess()});

  // ---------- tenant isolation ----------
  const other = created.authRegistry.issueTenantApiKey('Other Tenant').apiKey;
  const otherHist = await call('/api/history', {headers: {Authorization: `Bearer ${other}`}});
  check('other tenant cannot see history', otherHist.status === 200 && !otherHist.text.includes(requestId ?? '###'), otherHist.text.slice(0, 200));
  if (requestId) {
    const r = await call(`/api/requests/${requestId}`, {headers: {Authorization: `Bearer ${other}`}});
    check('other tenant cannot read request detail', r.status === 403 || r.status === 404 || r.status === 401, `got ${r.status}`);
  }
  if (projectId) await expect('other tenant cannot use project', '/api/retrieve', 403, {body: {url: 'https://example.com', projectId}, headers: {Authorization: `Bearer ${other}`}});

  // ---------- MCP ----------
  const mcpHeaders = {...bearer, Accept: 'application/json, text/event-stream'};
  await expect('mcp requires auth', '/mcp', 401, {body: {jsonrpc: '2.0', id: 1, method: 'initialize', params: {}}, headers: {Accept: 'application/json, text/event-stream'}});
  const parse = (t: string) => {
    const line = t.split('\n').find((l) => l.startsWith('data:'));
    try {
      return JSON.parse(line ? line.slice(5) : t);
    } catch {
      return null;
    }
  };
  const init = await call('/mcp', {body: {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'e2e', version: '1'}}}, headers: mcpHeaders});
  check('mcp initialize', init.status === 200, `got ${init.status} ${init.text.slice(0, 200)}`);
  const sid = init.headers.get('mcp-session-id') ?? '';
  const mh = {...mcpHeaders, ...(sid ? {'mcp-session-id': sid} : {})};
  await call('/mcp', {body: {jsonrpc: '2.0', method: 'notifications/initialized'}, headers: mh});
  const list = await call('/mcp', {body: {jsonrpc: '2.0', id: 2, method: 'tools/list'}, headers: mh});
  const toolNames: string[] = (parse(list.text)?.result?.tools ?? []).map((t: any) => t.name);
  check('mcp tools/list', toolNames.length >= 6, list.text.slice(0, 200));
  const toolArgs: Record<string, unknown> = {
    retrieve_url: {url: 'https://example.com'},
    extract_content: {url: 'https://example.com'},
    extract_structured_data: {url: 'https://example.com'},
    check_freshness: {url: 'https://example.com'},
    inspect_source: {url: 'https://example.com'},
    get_retrieval_trace: {request_id: requestId ?? 'oz_missing'},
  };
  let id = 10;
  for (const name of toolNames) {
    const r = await call('/mcp', {body: {jsonrpc: '2.0', id: id++, method: 'tools/call', params: {name, arguments: toolArgs[name] ?? {url: 'https://example.com'}}}, headers: mh});
    const msg = parse(r.text);
    check(`mcp tool ${name}`, r.status === 200 && msg?.result && !msg.result.isError, r.text.slice(0, 300));
  }
  const ssrf = await call('/mcp', {body: {jsonrpc: '2.0', id: id++, method: 'tools/call', params: {name: 'retrieve_url', arguments: {url: 'http://169.254.169.254/'}}}, headers: mh});
  check('mcp SSRF blocked', parse(ssrf.text)?.result?.isError === true || Boolean(parse(ssrf.text)?.error), ssrf.text.slice(0, 200));
  const prompts = await call('/mcp', {body: {jsonrpc: '2.0', id: id++, method: 'prompts/list'}, headers: mh});
  check('mcp prompts/list', (parse(prompts.text)?.result?.prompts ?? []).length >= 1, prompts.text.slice(0, 200));

  // ---------- password reset + session revoke ----------
  await expect('forgot password (known)', '/api/auth/forgot-password', 200, {body: {email}});
  await expect('forgot password (unknown, no enumeration)', '/api/auth/forgot-password', 200, {body: {email: 'nobody@example.com'}});
  const resetTok = tokens.find((t) => t.email === email && t.purpose === 'password_reset');
  await expect('reset password', '/api/auth/reset-password', 200, {body: {token: resetTok?.token, password: 'N3w-secret-pass'}});
  await expect('reset single-use', '/api/auth/reset-password', 400, {body: {token: resetTok?.token, password: 'An0ther-pass'}});
  await expect('old session revoked after reset', '/api/auth/me', 401, {headers: sess()});
  const relog = await expect('login with new password', '/api/auth/login', 200, {body: {email, password: 'N3w-secret-pass'}});
  cookie = (relog.headers.get('set-cookie') || '').split(';')[0];
  csrf = relog.json?.csrfToken;
  await expect('change password', '/api/auth/change-password', 200, {body: {currentPassword: 'N3w-secret-pass', newPassword: 'Ch4nged-pass-1'}, headers: sess()});
  await expect('revoke key', '/api/keys/revoke', 200, {body: {apiKey}, headers: sess()});
  await expect('revoked key rejected', '/api/retrieve', 401, {body: {url: 'https://example.com'}, headers: bearer});
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (failures.length) console.log('Failures:\n - ' + failures.join('\n - '));
  server.close();
  await Promise.allSettled([created.mcpServer.close(), created.engine.close(), created.customerAuth.close(), created.tenantRateLimiter.close()]);
  fs.rmSync(tmp, {recursive: true, force: true});
  process.exit(fail ? 1 : 0);
}
