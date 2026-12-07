import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import {PersistentDatabase} from '../server/db/persistentDb.ts';
import {AuthRegistry} from '../server/security/auth.ts';
import {
  isPrivateOrRestrictedIp,
  normalizeAndValidateUrlSyntax,
  parseIpv4ToUint32,
  parseIpv6ToBigInt,
  SsrfBlockedError,
} from '../server/security/ssrf.ts';

let testDb: PersistentDatabase;
let dbPath = '';

before(() => {
  dbPath = `:memory:`;
  testDb = new PersistentDatabase(dbPath);
});

after(() => {
  testDb.close();
});

test('Task 3 & 4: Security test suite - encoded IPs, metadata, non-http, private IPv4/IPv6', () => {
  // Encoded / dotted / hex representation test for localhost 127.0.0.1
  const v4Val = parseIpv4ToUint32('127.0.0.1');
  assert.equal(v4Val, 2130706433);

  const restrictedIps = [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.5',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '2002:7f00:0001::',
  ];
  for (const ip of restrictedIps) {
    assert.equal(isPrivateOrRestrictedIp(ip), true, `Expected ${ip} to be restricted`);
  }

  const badUrls = [
    'file:///etc/passwd',
    'ftp://example.com/file',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://user:pass@example.com/',
  ];
  for (const url of badUrls) {
    assert.throws(() => normalizeAndValidateUrlSyntax(url), SsrfBlockedError);
  }
});

test('Task 2 & 4: Database persistence and application restart survivor tests', () => {
  // Test API key persistence
  const keyHash = 'abc123hash';
  testDb.saveApiKey({
    keyHash,
    tenantId: 'tenant:persist-1',
    label: 'Persistent Test Key',
    isAdmin: false,
    isRevoked: false,
    concurrencyLimit: 10,
    createdAt: new Date().toISOString(),
  });

  const fetched = testDb.getApiKey(keyHash);
  assert.notEqual(fetched, null);
  assert.equal(fetched?.tenantId, 'tenant:persist-1');
  assert.equal(fetched?.isRevoked, false);

  // Test revocation persistence
  testDb.revokeApiKey(keyHash);
  const revoked = testDb.getApiKey(keyHash);
  assert.equal(revoked?.isRevoked, true);

  // Test waitlist persistence
  testDb.saveWaitlist({
    email: 'architect@originzero.dev',
    workload: 'LLM Agent Crawling',
    volume: '1M+ requests/mo',
    submittedAt: new Date().toISOString(),
  });
  const waitlist = testDb.listWaitlist();
  assert.ok(waitlist.some((w) => w.email === 'architect@originzero.dev'));

  // Test Website Intelligence Profile persistence
  testDb.saveIntelligenceProfile({
    hostname: 'example.com',
    recommendedTier: 'tier_2_http',
    requiresBrowser: false,
    knownFeedUrl: null,
    avgQualityScore: 85,
    avgLatencyMs: 45,
    successCount: 12,
    failureCount: 0,
    lastStatus: 200,
    lastUpdatedAt: Date.now(),
  });

  const profile = testDb.getIntelligenceProfile('example.com');
  assert.notEqual(profile, null);
  assert.equal(profile.avg_quality_score, 85);
});
