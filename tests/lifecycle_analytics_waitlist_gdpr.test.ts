import {describe, it, before, after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

import {loadOriginZeroConfig} from '../server/config/env.ts';
import {closeDatabase, getDatabase, initializeDatabase} from '../server/db/index.ts';
import {createOriginZeroApp} from '../server.ts';
type OriginZeroAppBundle = Awaited<ReturnType<typeof createOriginZeroApp>>;
import {
  renderWelcomeEmail,
  renderOnboardingNudgeEmail,
  renderFirstValueEmail,
  renderUsageThresholdEmail,
  renderFinetuneCompletedEmail,
  renderWeeklyDigestEmail,
} from '../server/email/templates/index.ts';
import {NotificationService, resetNotificationSqliteCache} from '../server/email/notificationService.ts';
import {ResendEmailService} from '../server/email/resendService.ts';
import {resetAnalyticsSqliteCache, recordAnalyticsEvent} from '../server/analytics/analyticsStore.ts';
import {resetGrowthSqliteCache} from '../server/growth/waitlistReferralService.ts';
import {TENANT_SCOPED_PURGE_RULES} from '../server/db/tenantPurgePlan.ts';

function extractCookie(res: Response, cookieName = 'oz_customer_sess'): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    if (line.startsWith(`${cookieName}=`)) {
      return line.split(';')[0];
    }
  }
  const single = res.headers.get('set-cookie') || '';
  const m = single.match(new RegExp(`${cookieName}=[^;]+`));
  return m ? m[0] : '';
}

async function jsonReq(baseUrl: string, pathname: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return {status: res.status, headers: res.headers, body, res};
}

describe('Launch-Readiness Layer: Lifecycle Emails, Analytics, Waitlist, Referrals, GDPR Purge & Founder Walkthrough', () => {
  let tmpDir: string;
  let dbPath: string;
  let vaultDir: string;
  let fixtureServer: http.Server;
  let fixtureUrl: string;
  let appBundle: OriginZeroAppBundle;
  let server: http.Server;
  let baseUrl: string;
  const adminKey = `adm_${crypto.randomBytes(16).toString('hex')}`;
  const sessionSecret = `sess_${crypto.randomBytes(24).toString('hex')}`;
  const prevEnv: Record<string, string | undefined> = {};

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-launch-layer-'));
    dbPath = path.join(tmpDir, 'launch.db');
    vaultDir = path.join(tmpDir, 'vault');
    fs.mkdirSync(vaultDir, {recursive: true});

    fixtureServer = http.createServer((_req, res) => {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(
        '<!doctype html><html><head><title>OriginZero Fixture Doc</title></head><body><main><h1>OriginZero Launch Guide</h1><p>This is a local fixture page for deterministic launch-gate testing across retrieval tiers, knowledge spaces, and datasets.</p></main></body></html>'
      );
    });
    await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', () => resolve()));
    const fAddr = fixtureServer.address() as {port: number};
    fixtureUrl = `http://127.0.0.1:${fAddr.port}/guide`;

    const overrides: Record<string, string> = {
      NODE_ENV: 'test',
      ORIGINZERO_DATABASE_DRIVER: 'sqlite',
      ORIGINZERO_SQLITE_PATH: dbPath,
      ORIGINZERO_SESSION_SECRET: sessionSecret,
      ORIGINZERO_API_SECRET: `api_${crypto.randomBytes(24).toString('hex')}`,
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_REQUIRE_API_KEY: 'true',
      ORIGINZERO_ANALYTICS_ENABLED: 'true',
      ORIGINZERO_WAITLIST_ENABLED: 'false',
      ORIGINZERO_DIGEST_EMAILS_ENABLED: 'false',
      ORIGINZERO_FINETUNING_ENABLED: 'true',
      ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED: 'false',
      ORIGINZERO_MONITORING_SCHEDULER_ENABLED: 'false',
    };
    for (const [k, v] of Object.entries(overrides)) {
      prevEnv[k] = process.env[k];
      process.env[k] = v;
    }

    resetNotificationSqliteCache();
    resetAnalyticsSqliteCache();
    resetGrowthSqliteCache();

    await initializeDatabase(process.env);
    const config = loadOriginZeroConfig(process.env);
    appBundle = await createOriginZeroApp({
      config,
      skipVite: true,
      allowLoopbackForTests: true,
      rawVaultConfig: {
        storageDriver: 'local',
        localRootDir: vaultDir,
        spoolDir: path.join(vaultDir, '.spool'),
        maxUploadBytes: 256 * 1024,
        maxZipEntries: 100,
        maxZipUncompressedBytes: 1024 * 1024,
        maxZipCompressionRatio: 25,
        s3: null,
      },
    });
    server = http.createServer(appBundle.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as {port: number};
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await new Promise<void>((resolve) => fixtureServer?.close(() => resolve()));
    await appBundle?.engine?.close?.().catch(() => {});
    await closeDatabase().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  it('renders all 6 lifecycle email templates with HTML + plain text, brand font stack, and no required images', () => {
    const base = 'https://app.originzero.test';
    const unsub = `${base}/api/notifications/unsubscribe?token=abc.def`;
    const templates = [
      renderWelcomeEmail({name: 'Ada', baseUrl: base}),
      renderOnboardingNudgeEmail({
        name: 'Ada',
        remainingSteps: 2,
        missingLabels: ['Create a Knowledge Space', 'Run your first search'],
        baseUrl: base,
        unsubscribeUrl: unsub,
      }),
      renderFirstValueEmail({name: 'Ada', actionLabel: 'web retrieval', baseUrl: base, unsubscribeUrl: unsub}),
      renderUsageThresholdEmail({
        name: 'Ada',
        metricLabel: 'requests',
        usedPct: 82,
        usedFormatted: '8,200',
        limitFormatted: '10,000',
        baseUrl: base,
        unsubscribeUrl: unsub,
      }),
      renderFinetuneCompletedEmail({
        name: 'Ada',
        jobName: 'support-lora-v1',
        modelId: 'ft:oz:support-v1',
        baseUrl: base,
        unsubscribeUrl: unsub,
      }),
      renderWeeklyDigestEmail({
        name: 'Ada',
        requestsServed: 1420,
        cacheHitRatePct: 68.4,
        topSources: ['docs.example.com'],
        spendFormatted: '$1.42',
        baseUrl: base,
        unsubscribeUrl: unsub,
      }),
    ];

    assert.equal(templates.length, 6);
    for (const tpl of templates) {
      assert.ok(tpl.subject.length > 5);
      assert.ok(tpl.html.includes('Figtree'));
      assert.ok(tpl.html.includes('#4f46e5'));
      assert.ok(!tpl.html.includes('<img'), 'Emails must not require images');
      assert.ok(tpl.text.length > 30);
      if (tpl.transactional) {
        assert.ok(!tpl.html.includes('Unsubscribe in one click'));
      } else {
        assert.ok(tpl.html.includes('Unsubscribe in one click'));
        assert.ok(tpl.text.includes('Unsubscribe:'));
      }
    }
    assert.ok(templates[0].text.includes('curl -X POST'));
    assert.ok(templates[1].subject.includes('2 steps'));
  });

  it('enforces notification preferences, transactional locks, signed one-click unsubscribe, and fail-closed Resend skip', async () => {
    const config = loadOriginZeroConfig(process.env);
    const unconfiguredEmail = new ResendEmailService({email: {resendApiKey: null, resendFromEmail: null, resendReplyTo: null}});
    const svc = new NotificationService({config, emailService: unconfiguredEmail});

    // Weekly digest defaults off
    const prefs = await svc.getPreferences('org_pref_test');
    assert.equal(prefs.find((p) => p.emailType === 'weekly_digest')?.enabled, false);
    assert.equal(prefs.find((p) => p.emailType === 'welcome')?.enabled, true);

    // Transactional emails cannot be disabled
    const locked = await svc.setPreference('org_pref_test', 'welcome', false);
    assert.equal(locked.ok, false);

    // Fail-closed skip when Resend is unconfigured
    const skipRes = await svc.deliverRenderedEmail(
      'org_pref_test',
      'ada@example.com',
      renderFirstValueEmail({name: 'Ada', actionLabel: 'retrieval', baseUrl})
    );
    assert.equal(skipRes.sent, false);
    assert.equal(skipRes.reason, 'resend_unconfigured');

    // Signed one-click unsubscribe (no login required)
    const token = svc.signUnsubscribeToken('org_pref_test', 'first_value');
    const badRes = await jsonReq(baseUrl, '/api/notifications/unsubscribe?token=tampered.token', {method: 'POST'});
    assert.equal(badRes.status, 400);

    const okRes = await jsonReq(baseUrl, `/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: 'POST',
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.enabled, false);

    const afterPrefs = await svc.getPreferences('org_pref_test');
    assert.equal(afterPrefs.find((p) => p.emailType === 'first_value')?.enabled, false);
  });

  it('tracks cookie-free public pageviews, enforces admin gate on Platform Analytics, and computes funnel + TTFV + tier split', async () => {
    const pv = await jsonReq(baseUrl, '/api/public/pageview', {
      method: 'POST',
      body: JSON.stringify({
        path: '/docs?secret=must-be-stripped',
        referrer: 'https://news.ycombinator.com/item?id=12345',
      }),
    });
    assert.equal(pv.status, 202);
    assert.equal(pv.body.recorded, true);

    // Unauthenticated / non-admin rejected
    const unauth = await jsonReq(baseUrl, '/api/admin/platform-analytics');
    assert.ok(unauth.status === 401 || unauth.status === 403, `Expected 401/403, got ${unauth.status}`);

    // Record synthetic events to confirm TTFV median calculation
    const t0 = new Date(Date.now() - 12 * 60_000).toISOString();
    const t1 = new Date(Date.now() - 2 * 60_000).toISOString();
    await recordAnalyticsEvent('org_analytics_seed', 'signup', {email: 'hidden@example.com'}, t0);
    await recordAnalyticsEvent('org_analytics_seed', 'email_verified', {}, t0);
    await recordAnalyticsEvent('org_analytics_seed', 'api_key_created', {}, t0);
    await recordAnalyticsEvent('org_analytics_seed', 'first_retrieve', {layer: 'LITE'}, t1);

    // Verify PII stripped from metadata_json
    const sqlite = new DatabaseSync(dbPath);
    const metaRow = sqlite
      .prepare(`SELECT metadata_json FROM analytics_events WHERE tenant_id = ? AND event = 'signup'`)
      .get('org_analytics_seed') as {metadata_json: string};
    assert.ok(!metaRow.metadata_json.includes('hidden@example.com'));
    const pvRow = sqlite.prepare(`SELECT path, referrer FROM public_pageviews LIMIT 1`).get() as {
      path: string;
      referrer: string;
    };
    assert.equal(pvRow.path, '/docs');
    assert.equal(pvRow.referrer, 'news.ycombinator.com');
    sqlite.close();

    const adminRes = await jsonReq(baseUrl, '/api/admin/platform-analytics?days=30', {
      headers: {'X-Admin-Key': adminKey},
    });
    assert.equal(adminRes.status, 200);
    assert.ok(adminRes.body.weeklyActiveTenants >= 1);
    assert.equal(adminRes.body.medianTimeToFirstValueMinutes, 10);
    assert.equal(adminRes.body.tierSplit.length, 4);
    assert.equal(adminRes.body.publicPageviews.total, 1);
  });

  it('runs the complete founder walkthrough on a clean tenant (signup -> verify -> key -> retrieve -> upload -> space -> search -> dataset -> referral -> GDPR full purge)', async () => {
    // 0. Create referrer tenant first to verify ?ref= attribution
    const refReg = await jsonReq(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Referrer Owner',
        email: 'referrer@launch.test',
        password: 'StrongLaunchPassword!1',
        organizationName: 'Referrer Org',
        acceptedTerms: true,
      }),
    });
    assert.equal(refReg.status, 201);
    const refCookie = extractCookie(refReg.res);
    const refMe = await jsonReq(baseUrl, '/api/referrals/me', {
      headers: {Cookie: refCookie},
    });
    assert.equal(refMe.status, 200);
    assert.match(refMe.body.code, /^ozr_[a-f0-9]{12}$/);
    assert.ok(!refMe.body.code.includes(refReg.body.organization.orgId));

    // 1. Signup founder tenant with referral code
    const reg = await jsonReq(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Founder Demo',
        email: 'founder@launch.test',
        password: 'StrongLaunchPassword!1',
        organizationName: 'Founder Workspace',
        productIntent: 'models',
        acceptedTerms: true,
        referralCode: refMe.body.code,
      }),
    });
    assert.equal(reg.status, 201);
    const founderCookie = extractCookie(reg.res);
    const founderCsrf = reg.body.csrfToken;
    const founderOrgId = reg.body.organization.orgId;
    const founderUserId = reg.body.user.id;
    const headers = {Cookie: founderCookie, 'X-CSRF-Token': founderCsrf};

    // 2. Verify email in DB (mirrors clicking emailed token)
    await getDatabase().markUserEmailVerified(founderUserId);

    // 3. Create API key
    const keyRes = await jsonReq(baseUrl, '/api/keys', {
      method: 'POST',
      headers,
      body: JSON.stringify({label: 'Founder Walkthrough Key', scopes: ['read', 'write']}),
    });
    assert.equal(keyRes.status, 201);
    assert.ok(keyRes.body.apiKey);

    // 4. Retrieve live web page (via local fixture server)
    const retrRes = await jsonReq(baseUrl, '/api/retrieve', {
      method: 'POST',
      headers: {Authorization: `Bearer ${keyRes.body.apiKey}`},
      body: JSON.stringify({url: fixtureUrl}),
    });
    assert.equal(retrRes.status, 200);
    assert.ok(retrRes.body.markdown?.includes('OriginZero Launch Guide'));

    // 5. Upload document into Raw Vault
    const uploadRes = await jsonReq(baseUrl, '/api/model-intelligence/vault/upload', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'text/markdown',
        'X-File-Name': 'launch-notes.md',
      },
      body: '# OriginZero Launch Notes\n\nFirst-party privacy-respecting analytics and lifecycle emails.',
    });
    assert.ok(uploadRes.status === 200 || uploadRes.status === 201, `vault upload status ${uploadRes.status}`);

    // 6. Create Knowledge Space
    const spaceRes = await jsonReq(baseUrl, '/api/model-intelligence/spaces', {
      method: 'POST',
      headers,
      body: JSON.stringify({name: 'Founder Launch Space', description: 'Walkthrough space'}),
    });
    assert.ok(spaceRes.status === 200 || spaceRes.status === 201, `space status ${spaceRes.status}`);

    // 7. Run retrieval search
    const searchRes = await jsonReq(baseUrl, '/api/model-intelligence/retrieval/search', {
      method: 'POST',
      headers,
      body: JSON.stringify({query: 'privacy analytics', mode: 'keyword', topK: 5}),
    });
    assert.equal(searchRes.status, 200);

    // 8. Create Dataset
    const dsRes = await jsonReq(baseUrl, '/api/model-intelligence/datasets', {
      method: 'POST',
      headers,
      body: JSON.stringify({name: 'Founder QA Dataset', datasetType: 'qa'}),
    });
    assert.ok(dsRes.status === 200 || dsRes.status === 201, `dataset status ${dsRes.status}`);

    // 9. Seed lifecycle preferences & referral code so GDPR purge checks them too
    await jsonReq(baseUrl, '/api/notifications/preferences', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({emailType: 'weekly_digest', enabled: true}),
    });
    await jsonReq(baseUrl, '/api/referrals/me', {headers: {Cookie: founderCookie}});

    // Give fire-and-forget referral attribution a moment to flush
    await new Promise((r) => setTimeout(r, 80));
    const refAfter = await jsonReq(baseUrl, '/api/referrals/me', {headers: {Cookie: refCookie}});
    assert.equal(refAfter.body.referralCount, 1);

    // 10. Full GDPR purge via DELETE /api/account
    const delRes = await jsonReq(baseUrl, '/api/account', {
      method: 'DELETE',
      headers,
      body: JSON.stringify({confirmDelete: 'DELETE', password: 'StrongLaunchPassword!1'}),
    });
    assert.equal(delRes.status, 200);
    assert.ok(delRes.body.deletedOrgIds.includes(founderOrgId));

    // Assert ZERO rows remain across every tenant-scoped table present in SQLite
    const sqlite = new DatabaseSync(dbPath);
    const existingTables = new Set(
      (sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{name: string}>).map(
        (r) => r.name
      )
    );
    for (const rule of TENANT_SCOPED_PURGE_RULES) {
      if (!existingTables.has(rule.table)) continue;
      const row = sqlite
        .prepare(`SELECT COUNT(*) AS cnt FROM "${rule.table}" WHERE "${rule.column}" = ?`)
        .get(founderOrgId) as {cnt: number};
      assert.equal(Number(row.cnt), 0, `Expected 0 rows remaining in ${rule.table}.${rule.column}`);
    }
    sqlite.close();
  });

  it('enforces waitlist mode position tracking and single-use expiring invite tokens', async () => {
    const wlConfig = loadOriginZeroConfig({
      ...process.env,
      ORIGINZERO_WAITLIST_ENABLED: 'true',
    });
    const emailSvc = new ResendEmailService({email: {resendApiKey: null, resendFromEmail: null, resendReplyTo: null}});
    const {WaitlistReferralService} = await import('../server/growth/waitlistReferralService.ts');
    const wl = new WaitlistReferralService({config: wlConfig, emailService: emailSvc});

    const first = await wl.joinWaitlist({email: 'wl1@example.com', workload: 'Agents'});
    const second = await wl.joinWaitlist({email: 'wl2@example.com', workload: 'Models'});
    assert.equal(second.entry.position, first.entry.position + 1);

    const dup = await wl.joinWaitlist({email: 'wl1@example.com'});
    assert.equal(dup.alreadyJoined, true);
    assert.equal(dup.entry.position, first.entry.position);

    const invite = await wl.issueWaitlistInvite(first.entry.entryId);
    assert.equal(invite.ok, true);
    if (!invite.ok) return;

    // Wrong email rejected
    const mismatch = await wl.consumeWaitlistInviteToken(invite.inviteToken, 'other@example.com');
    assert.equal(mismatch.ok, false);

    // Valid single-use token succeeds once
    const used = await wl.consumeWaitlistInviteToken(invite.inviteToken, 'wl1@example.com');
    assert.equal(used.ok, true);

    // Replay rejected
    const replay = await wl.consumeWaitlistInviteToken(invite.inviteToken, 'wl1@example.com');
    assert.equal(replay.ok, false);
    if (!replay.ok) assert.equal(replay.code, 'INVITE_TOKEN_USED');

    // Expired token rejected
    const sqlite = new DatabaseSync(dbPath);
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    sqlite
      .prepare(`UPDATE waitlist_entries SET invite_used_at = NULL, invite_expires_at = ? WHERE entry_id = ?`)
      .run(pastIso, first.entry.entryId);
    sqlite.close();

    const expired = await wl.consumeWaitlistInviteToken(invite.inviteToken, 'wl1@example.com');
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.code, 'INVITE_TOKEN_EXPIRED');
  });
});
