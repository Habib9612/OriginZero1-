import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {
  escapeHtml,
  ResendEmailService,
  type ResendClientLike,
} from '../server/email/resendService.ts';

test('ResendEmailService stays unconfigured without RESEND_API_KEY and RESEND_FROM_EMAIL and never hardcodes onboarding@resend.dev', async () => {
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'resend-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'resend-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const service = new ResendEmailService(cfg);
  assert.equal(service.isConfigured(), false);
  assert.deepEqual(service.getStatus(), {
    configured: false,
    hasApiKey: false,
    hasFromEmail: false,
    fromDomain: null,
  });

  const res = await service.sendWaitlistWelcomeEmail({
    email: 'delivered@resend.dev',
    workload: 'RAG',
    volume: '100k',
    submittedAt: '2026-12-10T12:00:00.000Z',
  });
  assert.equal(res.sent, false);
  assert.equal(res.statusCode, 503);
});

test('ResendEmailService escapes HTML, uses idempotencyKey, and handles { data, error } retries safely', async () => {
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'resend-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'resend-test-api-secret-0123456789abcdef',
      RESEND_FROM_EMAIL: 'OriginZero <noreply@originzero.example>',
      RESEND_REPLY_TO: 'support@originzero.example',
    },
    ['node', 'server.ts']
  );

  const sentPayloads: Array<{payload: unknown; options: unknown}> = [];
  let attempts = 0;

  const mockClient: ResendClientLike = {
    emails: {
      async send(payload, options) {
        attempts += 1;
        sentPayloads.push({payload, options});
        if (attempts === 1) {
          return {
            data: null,
            error: {message: 'Rate limit exceeded', name: 'rate_limit_exceeded', statusCode: 429},
          };
        }
        return {data: {id: 'email_test_123'}, error: null};
      },
    },
  };

  const service = new ResendEmailService(cfg, {client: mockClient, retryDelayMs: 5});
  assert.equal(service.isConfigured(), true);
  assert.equal(service.getStatus().fromDomain, 'originzero.example');

  const res = await service.sendWaitlistWelcomeEmail({
    email: 'delivered@resend.dev',
    workload: '<script>alert(1)</script>',
    volume: '10M+ & growing',
    submittedAt: '2026-12-10T12:00:00.000Z',
  });

  assert.equal(res.sent, true);
  assert.equal(res.id, 'email_test_123');
  assert.equal(attempts, 2);

  const first = sentPayloads[0] as {
    payload: {from: string; to: string[]; html: string; replyTo?: string};
    options?: {idempotencyKey?: string};
  };
  assert.equal(first.payload.from, 'OriginZero <noreply@originzero.example>');
  assert.deepEqual(first.payload.to, ['delivered@resend.dev']);
  assert.equal(first.payload.replyTo, 'support@originzero.example');
  assert.equal(first.payload.html.includes('<script>'), false);
  assert.ok(first.payload.html.includes(escapeHtml('<script>alert(1)</script>')));
  assert.ok(first.options?.idempotencyKey?.startsWith('waitlist-'));

  // Non-retryable 400 error must NOT retry
  let badAttempts = 0;
  const badClient: ResendClientLike = {
    emails: {
      async send() {
        badAttempts += 1;
        return {
          data: null,
          error: {message: 'Invalid recipient', name: 'validation_error', statusCode: 400},
        };
      },
    },
  };
  const badService = new ResendEmailService(cfg, {client: badClient, retryDelayMs: 5});
  const badRes = await badService.sendTestEmail({to: 'bounced@resend.dev'});
  assert.equal(badRes.sent, false);
  assert.equal(badRes.statusCode, 400);
  assert.equal(badAttempts, 1);
});

test('Email endpoints enforce authentication, admin privilege, and clean unconfigured 503 responses', async () => {
  const adminKey = 'resend-route-admin-key-0123456789';
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_SESSION_SECRET: 'resend-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'resend-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const {app, engine, authRegistry} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tenant = authRegistry.issueTenantApiKey('Email Test Tenant');

  try {
    const unauthStatus = await fetch(`${baseUrl}/api/email/status`);
    assert.equal(unauthStatus.status, 401);

    const tenantStatus = await fetch(`${baseUrl}/api/email/status`, {
      headers: {Authorization: `Bearer ${tenant.apiKey}`},
    });
    assert.equal(tenantStatus.status, 200);
    const statusJson = (await tenantStatus.json()) as {configured: boolean};
    assert.equal(statusJson.configured, false);

    const unauthTest = await fetch(`${baseUrl}/api/email/test`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({to: 'delivered@resend.dev'}),
    });
    assert.equal(unauthTest.status, 401);

    const nonAdminTest = await fetch(`${baseUrl}/api/email/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenant.apiKey}`,
      },
      body: JSON.stringify({to: 'delivered@resend.dev'}),
    });
    assert.equal(nonAdminTest.status, 403);

    const adminTest = await fetch(`${baseUrl}/api/email/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({to: 'delivered@resend.dev'}),
    });
    assert.equal(adminTest.status, 503);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
