import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type net from 'node:net';
import {ConnectorRegistry} from '../server/model-intelligence/connectors/connectorRegistry.ts';
import type {ConnectorRuntimeContext} from '../server/model-intelligence/connectors/types.ts';
import {ArxivConnector, ARXIV_LICENSE} from '../server/model-intelligence/connectors/adapters/arxivConnector.ts';
import {OpenAlexConnector, OPENALEX_LICENSE} from '../server/model-intelligence/connectors/adapters/openalexConnector.ts';
import {SecEdgarConnector, SEC_EDGAR_LICENSE} from '../server/model-intelligence/connectors/adapters/secEdgarConnector.ts';
import {
  StackExchangeConnector,
  STACK_EXCHANGE_LICENSE,
} from '../server/model-intelligence/connectors/adapters/stackExchangeConnector.ts';
import {RedditConnector, REDDIT_LICENSE} from '../server/model-intelligence/connectors/adapters/redditConnector.ts';
import {YouTubeConnector, YOUTUBE_LICENSE} from '../server/model-intelligence/connectors/adapters/youtubeConnector.ts';

function makeCtx(overrides: Partial<ConnectorRuntimeContext> = {}): ConnectorRuntimeContext {
  return {
    connectorId: 'conn_test',
    tenantId: 'tenant:ext-test',
    projectId: null,
    config: {},
    secret: {},
    checkpoint: null,
    selectedResourceIds: [],
    timeoutMs: 5000,
    maxResourceBytes: 2_000_000,
    maxResourcesPerSync: 25,
    ...overrides,
  };
}

test('Task 2 Flag-gating: all 6 extended connectors are disabled by default and enabled only via env flags', () => {
  const defaultReg = new ConnectorRegistry();
  for (const p of ['arxiv', 'openalex', 'sec_edgar', 'stack_exchange', 'reddit', 'youtube']) {
    assert.strictEqual(defaultReg.getAdapter(p), null, `${p} must be OFF by default`);
  }
  const catalog = defaultReg.listCatalog({includePlanned: true});
  for (const p of ['arxiv', 'openalex', 'sec_edgar', 'stack_exchange', 'reddit', 'youtube']) {
    const entry = catalog.find((c) => c.provider === p);
    assert.ok(entry, `${p} should appear in full catalog as flag-gated`);
    assert.strictEqual(entry.implemented, false);
    assert.ok(entry.featureFlag?.startsWith('ORIGINZERO_CONNECTOR_'));
  }

  const enabledReg = new ConnectorRegistry({enabledExtendedProviders: true});
  for (const p of ['arxiv', 'openalex', 'sec_edgar', 'stack_exchange', 'reddit', 'youtube']) {
    assert.ok(enabledReg.getAdapter(p), `${p} should resolve when enabled`);
  }
});

test('Task 2 Mocked HTTP Fixtures: all 6 official API connectors validate, discover, fetch, checkpoint, and stamp license metadata', async (t) => {
  let seenSecUserAgent = '';
  let seenRedditBearer = '';
  let seenYouTubeApiKey = '';

  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');

    // arXiv Atom XML fixture
    if (u.pathname.startsWith('/arxiv')) {
      res.writeHead(200, {'Content-Type': 'application/atom+xml; charset=utf-8'});
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query: cat:cs.AI</title>
  <entry>
    <id>http://arxiv.org/abs/2501.00002v1</id>
    <updated>2025-01-03T12:00:00Z</updated>
    <published>2025-01-03T12:00:00Z</published>
    <title>Newer Retrieval Paper</title>
    <summary>Advances in hybrid routing.</summary>
    <author><name>Ada Lovelace</name></author>
    <category term="cs.AI"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2501.00001v1</id>
    <updated>2025-01-01T10:00:00Z</updated>
    <published>2025-01-01T10:00:00Z</published>
    <title>Older Retrieval Paper</title>
    <summary>Baseline routing study.</summary>
    <author><name>Grace Hopper</name></author>
    <category term="cs.AI"/>
  </entry>
</feed>`);
      return;
    }

    // OpenAlex JSON fixture
    if (u.pathname.startsWith('/openalex/works')) {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          meta: {count: 2, next_cursor: null},
          results: [
            {
              id: 'https://openalex.org/W1002',
              title: 'OpenAlex CC0 Metadata Study',
              doi: 'https://doi.org/10.1000/oa2',
              publication_year: 2025,
              updated_date: '2025-02-10T00:00:00Z',
              cited_by_count: 14,
              authorships: [{author: {display_name: 'Alan Turing'}}],
            },
            {
              id: 'https://openalex.org/W1001',
              title: 'Older OpenAlex Work',
              doi: 'https://doi.org/10.1000/oa1',
              publication_year: 2024,
              updated_date: '2025-01-05T00:00:00Z',
              cited_by_count: 3,
              authorships: [{author: {display_name: 'Claude Shannon'}}],
            },
          ],
        })
      );
      return;
    }

    // SEC EDGAR submissions JSON fixture
    if (u.pathname.startsWith('/sec/submissions/')) {
      seenSecUserAgent = String(req.headers['user-agent'] ?? '');
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          cik: '0000320193',
          name: 'Example Corp',
          filings: {
            recent: {
              accessionNumber: ['0000320193-25-000010', '0000320193-24-000001'],
              form: ['10-K', '10-Q'],
              filingDate: ['2025-02-01', '2024-11-01'],
              primaryDocument: ['a10k.htm', 'a10q.htm'],
              primaryDocDescription: ['Annual Report', 'Quarterly Report'],
            },
          },
        })
      );
      return;
    }

    // Stack Exchange v2.3 fixture
    if (u.pathname === '/stackexchange/questions') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          has_more: false,
          quota_remaining: 299,
          items: [
            {
              question_id: 9002,
              title: 'How to handle incremental cursors?',
              link: 'https://stackoverflow.com/questions/9002',
              last_activity_date: 1738000000,
              score: 18,
              answer_count: 1,
              tags: ['typescript'],
              owner: {display_name: 'dev_user'},
              body: '<p>Question body</p>',
            },
            {
              question_id: 9001,
              title: 'Previous question',
              link: 'https://stackoverflow.com/questions/9001',
              last_activity_date: 1735000000,
              score: 5,
              answer_count: 0,
              tags: ['node.js'],
              owner: {display_name: 'dev_user_2'},
              body: '<p>Old question</p>',
            },
          ],
        })
      );
      return;
    }

    if (u.pathname.match(/^\/stackexchange\/questions\/\d+\/answers$/)) {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          items: [
            {
              score: 12,
              is_accepted: true,
              owner: {display_name: 'expert'},
              body_markdown: 'Use durable timestamps.',
            },
          ],
        })
      );
      return;
    }

    // Reddit OAuth2 token + API fixtures
    if (u.pathname === '/reddit-oauth/access_token' && req.method === 'POST') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({access_token: 'mock_reddit_token_123', token_type: 'bearer', expires_in: 3600}));
      return;
    }
    if (u.pathname === '/reddit/r/MachineLearning/about.json') {
      seenRedditBearer = String(req.headers.authorization ?? '');
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({data: {display_name: 'MachineLearning', subscribers: 3000000}}));
      return;
    }
    if (u.pathname === '/reddit/r/MachineLearning/new.json') {
      seenRedditBearer = String(req.headers.authorization ?? '');
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          data: {
            after: null,
            children: [
              {
                data: {
                  id: 'p2',
                  name: 't3_p2',
                  title: 'Post Two',
                  author: 'researcher_2',
                  permalink: '/r/MachineLearning/comments/p2/post_two/',
                  created_utc: 1738000500,
                  score: 42,
                  num_comments: 3,
                  selftext: 'Second post text.',
                },
              },
              {
                data: {
                  id: 'p1',
                  name: 't3_p1',
                  title: 'Post One',
                  author: 'researcher_1',
                  permalink: '/r/MachineLearning/comments/p1/post_one/',
                  created_utc: 1735000000,
                  score: 10,
                  num_comments: 1,
                  selftext: 'First post text.',
                },
              },
            ],
          },
        })
      );
      return;
    }
    if (u.pathname === '/reddit/comments/p2.json') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify([{data: {children: []}}, {data: {children: [{data: {author: 'commenter', body: 'Nice paper'}}]}}]));
      return;
    }

    // YouTube Data API v3 fixtures (official API metadata + captions ONLY)
    if (u.pathname.startsWith('/youtube/')) {
      seenYouTubeApiKey = u.searchParams.get('key') ?? '';
      if (u.pathname === '/youtube/playlistItems') {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(
          JSON.stringify({
            items: [
              {
                etag: 'yt-etag-2',
                snippet: {
                  title: 'Architecture Walkthrough',
                  channelId: 'UC123',
                  channelTitle: 'OriginZero Dev',
                  publishedAt: '2025-02-01T12:00:00Z',
                  resourceId: {videoId: 'vid2'},
                },
                contentDetails: {videoId: 'vid2'},
              },
              {
                etag: 'yt-etag-1',
                snippet: {
                  title: 'Intro Talk',
                  channelId: 'UC123',
                  channelTitle: 'OriginZero Dev',
                  publishedAt: '2025-01-01T12:00:00Z',
                  resourceId: {videoId: 'vid1'},
                },
                contentDetails: {videoId: 'vid1'},
              },
            ],
          })
        );
        return;
      }
      if (u.pathname === '/youtube/videos') {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(
          JSON.stringify({
            items: [
              {
                id: 'vid2',
                etag: 'yt-etag-2',
                snippet: {
                  title: 'Architecture Walkthrough',
                  channelId: 'UC123',
                  channelTitle: 'OriginZero Dev',
                  publishedAt: '2025-02-01T12:00:00Z',
                  description: 'Official API video metadata.',
                },
                statistics: {viewCount: '1200'},
              },
            ],
          })
        );
        return;
      }
      if (u.pathname === '/youtube/captions') {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(
          JSON.stringify({
            items: [
              {id: 'cap1', snippet: {language: 'en', name: 'English', trackKind: 'standard'}},
            ],
          })
        );
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  const base = `http://127.0.0.1:${addr.port}`;

  const guardOptions = {
    allowLoopbackForTests: true,
    apiBaseOverrides: {
      arxiv: `${base}/arxiv`,
      openalex: `${base}/openalex`,
      sec_edgar: `${base}/sec`,
      stack_exchange: `${base}/stackexchange`,
      reddit: `${base}/reddit`,
      reddit_oauth: `${base}/reddit-oauth/access_token`,
      youtube: `${base}/youtube`,
    },
  };

  try {
    await t.test('arXiv adapter: Atom parse, 1 req/3s policy config, license, and published checkpoint', async () => {
      const adapter = new ArxivConnector({guardOptions, minIntervalMs: 35});
      const manifest = adapter.getManifest();
      assert.strictEqual(manifest.category, 'research');
      assert.strictEqual(manifest.rateLimitInfo.requestsPerMinute, 20);
      assert.strictEqual(manifest.rateLimitInfo.maxConcurrency, 1);
      assert.strictEqual(adapter.validateConfiguration({}, 'none').valid, false);
      assert.strictEqual(adapter.validateConfiguration({category: 'cs.AI'}, 'none').valid, true);

      const ctx = makeCtx({config: {category: 'cs.AI'}});
      const t0 = Date.now();
      await adapter.testConnection(ctx);
      const discovered = await adapter.discoverResources(ctx);
      // Verify throttle delay executed between consecutive requests
      assert.ok(Date.now() - t0 >= 25);
      assert.strictEqual(discovered.resources.length, 2);
      assert.strictEqual(discovered.resources[0].metadata.license, ARXIV_LICENSE);

      const fetched = await adapter.fetchResource(ctx, discovered.resources[0].externalResourceId, discovered.resources[0]);
      assert.strictEqual(fetched.metadata.license, ARXIV_LICENSE);

      const ch1 = await adapter.fetchResourceChanges(ctx, null);
      assert.strictEqual(ch1.changes.length, 2);
      assert.strictEqual(ch1.nextCheckpoint?.cursorValue, '2025-01-03T12:00:00Z');
      // Subsequent round-trip at newest checkpoint skips older entries and stays at checkpoint
      const ch2 = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: '2025-01-01T10:00:00Z',
        changeToken: '2025-01-01T10:00:00Z',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch2.changes.length, 1);
      assert.strictEqual(ch2.changes[0].externalResourceId, '2501.00002v1');
    });

    await t.test('OpenAlex adapter: polite-pool mailto validation, CC0-1.0 license, updated_date checkpoint', async () => {
      const adapter = new OpenAlexConnector({guardOptions});
      assert.strictEqual(adapter.getManifest().category, 'research');
      assert.strictEqual(adapter.validateConfiguration({}, 'none').valid, false);
      assert.strictEqual(adapter.validateConfiguration({mailto: 'team@example.com'}, 'none').valid, true);

      const ctx = makeCtx({config: {mailto: 'team@example.com'}});
      const okRes = await adapter.testConnection(ctx);
      assert.strictEqual(okRes.ok, true);
      const disc = await adapter.discoverResources(ctx);
      assert.strictEqual(disc.resources.length, 2);
      assert.strictEqual(disc.resources[0].metadata.license, OPENALEX_LICENSE);

      const fetched = await adapter.fetchResource(ctx, 'W1002', disc.resources[0]);
      assert.strictEqual(fetched.metadata.license, OPENALEX_LICENSE);

      const ch = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: '2025-01-10T00:00:00Z',
        changeToken: '2025-01-10T00:00:00Z',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch.changes.length, 1);
      assert.strictEqual(ch.nextCheckpoint?.cursorValue, '2025-02-10T00:00:00Z');
    });

    await t.test('SEC EDGAR adapter: mandatory User-Agent email validation, public-domain license, accession checkpoint', async () => {
      const adapter = new SecEdgarConnector({guardOptions});
      assert.strictEqual(adapter.getManifest().category, 'regulatory');
      assert.strictEqual(adapter.validateConfiguration({cik: '320193'}, 'none').valid, false);
      assert.strictEqual(
        adapter.validateConfiguration({cik: '320193', userAgentEmail: 'sec@example.com'}, 'none').valid,
        true
      );

      const ctx = makeCtx({config: {cik: '0000320193', userAgentEmail: 'sec@example.com'}});
      const okRes = await adapter.testConnection(ctx);
      assert.strictEqual(okRes.ok, true);
      assert.ok(seenSecUserAgent.includes('sec@example.com'));

      const disc = await adapter.discoverResources(ctx);
      assert.strictEqual(disc.resources.length, 2);
      assert.strictEqual(disc.resources[0].metadata.license, SEC_EDGAR_LICENSE);

      const fetched = await adapter.fetchResource(ctx, '0000320193-25-000010', disc.resources[0]);
      assert.strictEqual(fetched.metadata.license, SEC_EDGAR_LICENSE);

      const ch = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: '0000320193-24-000001',
        changeToken: '0000320193-24-000001',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch.changes.length, 1);
      assert.strictEqual(ch.changes[0].externalResourceId, '0000320193-25-000010');
      assert.strictEqual(ch.nextCheckpoint?.cursorValue, '0000320193-25-000010');
    });

    await t.test('Stack Exchange adapter: mandatory CC BY-SA 4.0 license metadata and activity checkpoint', async () => {
      const adapter = new StackExchangeConnector({guardOptions});
      assert.strictEqual(adapter.getManifest().category, 'community');
      assert.strictEqual(adapter.validateConfiguration({}, 'none').valid, false);
      assert.strictEqual(adapter.validateConfiguration({site: 'stackoverflow'}, 'none').valid, true);

      const ctx = makeCtx({config: {site: 'stackoverflow', includeAnswers: true}});
      const okRes = await adapter.testConnection(ctx);
      assert.strictEqual(okRes.ok, true);

      const disc = await adapter.discoverResources(ctx);
      assert.strictEqual(disc.resources.length, 2);
      assert.strictEqual(disc.resources[0].metadata.license, 'CC BY-SA 4.0');
      assert.strictEqual(disc.resources[0].metadata.license, STACK_EXCHANGE_LICENSE);

      const fetched = await adapter.fetchResource(ctx, 'q:9002', disc.resources[0]);
      assert.strictEqual(fetched.metadata.license, 'CC BY-SA 4.0');
      assert.ok(fetched.content.toString('utf8').includes('Use durable timestamps.'));

      const ch = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: '1735000000',
        changeToken: '1735000000',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch.changes.length, 1);
      assert.strictEqual(ch.nextCheckpoint?.cursorValue, '1738000000');
    });

    await t.test('Reddit adapter: OAuth2 script-app vault exchange, reddit-api-terms license, fullname checkpoint', async () => {
      const adapter = new RedditConnector({guardOptions});
      assert.strictEqual(adapter.getManifest().category, 'community');
      assert.strictEqual(adapter.validateConfiguration({subreddit: 'MachineLearning'}, 'oauth2').valid, true);

      const ctx = makeCtx({
        config: {subreddit: 'MachineLearning', sort: 'new'},
        secret: {clientId: 'cid', clientSecret: 'csec'},
      });
      const okRes = await adapter.testConnection(ctx);
      assert.strictEqual(okRes.ok, true);
      assert.strictEqual(seenRedditBearer, 'Bearer mock_reddit_token_123');

      const disc = await adapter.discoverResources(ctx);
      assert.strictEqual(disc.resources.length, 2);
      assert.strictEqual(disc.resources[0].metadata.license, REDDIT_LICENSE);

      const fetched = await adapter.fetchResource(ctx, 't3_p2', disc.resources[0]);
      assert.strictEqual(fetched.metadata.license, REDDIT_LICENSE);

      const ch = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: 't3_p1',
        changeToken: 't3_p1',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch.changes.length, 1);
      assert.strictEqual(ch.changes[0].externalResourceId, 't3_p2');
      assert.strictEqual(ch.nextCheckpoint?.cursorValue, 't3_p2');
    });

    await t.test('YouTube Data API v3 adapter: captions & metadata ONLY via vault key, youtube-api-terms license', async () => {
      const adapter = new YouTubeConnector({guardOptions});
      assert.strictEqual(adapter.getManifest().category, 'media');
      assert.strictEqual(adapter.validateConfiguration({playlistId: 'PL123'}, 'api_token').valid, true);

      const ctx = makeCtx({
        config: {playlistId: 'PL123', includeCaptionsMetadata: true},
        secret: {apiToken: 'yt_mock_key_abc'},
      });
      const okRes = await adapter.testConnection(ctx);
      assert.strictEqual(okRes.ok, true);
      assert.strictEqual(seenYouTubeApiKey, 'yt_mock_key_abc');

      const disc = await adapter.discoverResources(ctx);
      assert.strictEqual(disc.resources.length, 2);
      assert.strictEqual(disc.resources[0].metadata.license, YOUTUBE_LICENSE);

      const fetched = await adapter.fetchResource(ctx, 'video:vid2', disc.resources[0]);
      assert.strictEqual(fetched.metadata.license, YOUTUBE_LICENSE);
      assert.ok(fetched.content.toString('utf8').includes('English'));

      const ch = await adapter.fetchResourceChanges(ctx, {
        scopeKey: 'default',
        cursorValue: '2025-01-01T12:00:00Z',
        changeToken: '2025-01-01T12:00:00Z',
        metadata: {},
        updatedAt: new Date().toISOString(),
      });
      assert.strictEqual(ch.changes.length, 1);
      assert.strictEqual(ch.changes[0].externalResourceId, 'video:vid2');
      assert.strictEqual(ch.nextCheckpoint?.cursorValue, '2025-02-01T12:00:00Z');
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
