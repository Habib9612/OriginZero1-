# OriginZero Benchmark Results

**Dataset:** `v2.4-verified-100` — **controlled local fixtures split (54 of 100 items)**
**Label:** `local fixtures, 2026-12-28, no-.git-sandbox`
**Engine:** `IntelligenceEngine` + `startBenchmarkFixtureServer()` (real local HTTP + real headless Chromium `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell`)
**Note:** The 46 `public_live` items were **not** executed in this offline-reproducible run so results do not depend on external network availability or live site rate limits. All numbers below are measured directly from the local fixture run — zero mocks, zero fabricated values.

---

## Headline Metrics (54 Controlled Local Fixtures)

| Metric | Value | Notes |
| --- | --- | --- |
| Total items executed | **54** | 46 expected-accessible, 8 negative/restricted |
| Accessible success rate | **46 / 46 (100.0%)** | Zero failures on accessible fixtures |
| Error-handling accuracy | **8 / 8 (100.0%)** | 3 SSRF blocks, 3 restricted/challenge, 2 HTTP 404/empty |
| Avg latency (cold pass) | **199 ms** | Excludes 3 pre-fetch SSRF rejections |
| p50 latency | **9 ms** | Lightweight HTTP/feed paths |
| p95 latency | **891 ms** | Driven by 10 real Chromium SPA hydration runs |
| Avg quality score | **85 / 100** | Across 46 successful accessible retrievals |
| Cache hits / 304 revalidated | **0 / 0** | Single cold pass (`ghost_cache`: 0%) |
| Browsers avoided | **36 / 46 (78.3%)** | Only 10 `javascript_heavy` SPA shells escalated to Chromium |

---

## Layer Distribution (All 54 Items)

| Layer | Count | Share (%) | Role |
| --- | --- | --- | --- |
| `ghost_cache` | 0 | 0.0% | Cache hit (single cold pass; warm pass hits cache) |
| `lite_http` | 33 | 61.1% | Direct HTTP fetch + HTML extraction (incl. 5 expected error/restricted responses) |
| `lite_feed` | 8 | 14.8% | RSS/Atom/XML sitemap structured ingestion |
| `edge_feed_upgrade` | 0 | 0.0% | Backup extraction / feed upgrade |
| `live_browser` | 10 | 18.5% | Real headless Chromium for client-hydrated SPAs |
| `security_blocked` | 3 | 5.6% | Pre-fetch SSRF / private-address guard blocks |

---

## Modeled Cost vs. Browser-Everything Baseline

Rates come directly from `server/billing/costUnits.ts` (modeled relative billing units and display estimates, **not** actual cloud vendor invoices):

- `ghost_cache`: `0.05` units (`$0.12 / 1k`)
- `lite_feed`: `0.80` units (`$0.12 / 1k`)
- `lite_http`: `1.00` unit (`$0.28 / 1k`)
- `live_browser`: `25.00` units (`$2.40 / 1k`)

| Comparison (46 Successful Accessible Retrievals) | OriginZero Adaptive Routing | Browser-Everything Baseline | Savings |
| --- | --- | --- | --- |
| Relative compute units | **284.40 units** | 1,150.00 units | **75.3%** |
| Modeled display cost (46 items) | **$0.03280** | $0.11040 | **70.3%** |
| Modeled cost per 1,000 successes | **$0.713 / 1k** | $2.400 / 1k | **70.3%** |

---

## Category Breakdown

| Category | Total | Accessible OK | Expected Outcome Matched | Layers Used |
| --- | --- | --- | --- | --- |
| `static_html` | 3 | 3 | 3 / 3 | `lite_http`: 3 |
| `javascript_heavy` | 10 | 10 | 10 / 10 | `live_browser`: 10 |
| `blog_rss` | 2 | 2 | 2 / 2 | `lite_feed`: 2 |
| `sitemap_site` | 6 | 6 | 6 / 6 | `lite_feed`: 6 |
| `json_ld_site` | 9 | 9 | 9 / 9 | `lite_http`: 9 |
| `pagination` | 8 | 8 | 8 / 8 | `lite_http`: 8 |
| `redirects` | 4 | 4 | 4 / 4 | `lite_http`: 4 |
| `frequently_changing` | 4 | 4 | 4 / 4 | `lite_http`: 4 |
| `anti_bot` | 3 | 0 | 3 / 3 | `lite_http`: 3 |
| `inaccessible` | 5 | 0 | 5 / 5 | `lite_http`: 2, `security_blocked`: 3 |

## Failures & Discrepancies

- **Controlled local fixtures:** **0 failures** (46/46 accessible succeeded; 8/8 negative/restricted cases matched expected outcome).
- **Deferred items:** 46 `public_live` URLs in `v2.4-verified-100` were excluded from this offline fixture run.
- **Note on sandbox Git SHA:** `/app/applet` contains no `.git` directory, so no commit SHA is available for this snapshot.
