import assert from 'node:assert/strict';
import test from 'node:test';
import {TenantRateLimiter} from '../server/security/rateLimiter.ts';
import {isResendConfigured} from '../server/email/resendService.ts';
import {estimateRetrievalCost} from '../server/billing/costUnits.ts';

test('TenantRateLimiter enforces per-minute budget', () => {
  const limiter = new TenantRateLimiter(3);
  assert.equal(limiter.check('t1').allowed, true);
  assert.equal(limiter.check('t1').allowed, true);
  assert.equal(limiter.check('t1').allowed, true);
  const blocked = limiter.check('t1');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(limiter.check('t2').allowed, true);
});

test('Resend is fail-closed when unconfigured', () => {
  assert.equal(isResendConfigured({}), false);
  assert.equal(isResendConfigured({RESEND_API_KEY: 'x'}), false);
  assert.equal(isResendConfigured({RESEND_API_KEY: 'x', RESEND_FROM_EMAIL: 'a@b.com'}), true);
});

test('cost units remain deterministic for billing ledger', () => {
  assert.equal(estimateRetrievalCost('lite_http', false).costUnits, 1);
  assert.equal(estimateRetrievalCost('live_browser', true).costUnits, 0);
});
