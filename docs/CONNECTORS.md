# OriginZero Official Source Connectors

OriginZero ingests external knowledge sources exclusively through documented, official APIs or customer-authorized endpoints guarded by SSRF/DNS-pinning checks (`connectorGuard.ts`) and encrypted credentials (`credentialVault`).

Every extended connector is gated behind an environment flag (all `false` by default), implements incremental sync via `fetchResourceChanges` checkpoints, respects provider rate limits via `rateLimitInfo`, and stamps explicit license provenance into `DiscoveredResource.metadata.license` and `FetchedResource.metadata.license`.

---

## Core Workspace Connectors (Always Registered)

| Provider | Category | Auth Methods | Rate Limit |
| --- | --- | --- | --- |
| `google_drive` | `cloud_storage` | `oauth2` | `rateLimitInfo` |
| `notion` | `knowledge_management` | `oauth2`, `api_token` | `rateLimitInfo` |
| `slack` | `communication` | `oauth2`, `api_token` | `rateLimitInfo` |
| `github` | `software_development` | `oauth2`, `pat` | `rateLimitInfo` |
| `sharepoint` | `cloud_storage` | `oauth2` | `rateLimitInfo` |
| `postgresql` | `databases` | `db_credentials` | `rateLimitInfo` |
| `generic_rest` | `business_systems` | `api_token`, `oauth2`, `none` | `rateLimitInfo` |

---

## Extended Official-API Connectors (Flag-Gated, Default OFF)

| Provider | Category | Env Flag (Default `false`) | Official API Endpoint | Checkpoint (`fetchResourceChanges`) | License Metadata (`metadata.license`) | Rate Limit Policy |
| --- | --- | --- | --- | --- | --- | --- |
| `arxiv` | `research` | `ORIGINZERO_CONNECTOR_ARXIV_ENABLED` | `https://export.arxiv.org/api/query` (Atom XML) | Last seen `<published>` timestamp | `arXiv non-exclusive distribution` | 1 req / 3s (`requestsPerMinute: 20`, `maxConcurrency: 1`, `requestsPerSecond: 0.33`) |
| `openalex` | `research` | `ORIGINZERO_CONNECTOR_OPENALEX_ENABLED` | `https://api.openalex.org/works` (JSON + polite-pool `mailto`) | `updated_date` ISO timestamp cursor | `CC0-1.0` | Polite pool (`requestsPerMinute: 600`, `maxConcurrency: 4`, `requestsPerSecond: 10`) |
| `sec_edgar` | `regulatory` | `ORIGINZERO_CONNECTOR_SEC_EDGAR_ENABLED` | `https://data.sec.gov/submissions/` (JSON + mandatory `User-Agent` email) | Latest SEC filing accession number | `public-domain` | SEC fair-access (`requestsPerMinute: 600`, `maxConcurrency: 2`, `requestsPerSecond: 10`) |
| `stack_exchange` | `community` | `ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED` | `https://api.stackexchange.com/2.3/questions` | `last_activity_date` unix timestamp | `CC BY-SA 4.0` | App key / IP quota (`requestsPerMinute: 300`, `maxConcurrency: 2`) |
| `reddit` | `community` | `ORIGINZERO_CONNECTOR_REDDIT_ENABLED` | `https://oauth.reddit.com` (OAuth2 script-app flow via credential vault) | Last seen post fullname (`t3_...`) / timestamp | `reddit-api-terms` | OAuth app limit (`requestsPerMinute: 60`, `maxConcurrency: 2`, `requestsPerSecond: 1`) |
| `youtube` | `media` | `ORIGINZERO_CONNECTOR_YOUTUBE_ENABLED` | `https://www.googleapis.com/youtube/v3` (metadata & captions API only; no scraping, no `yt-dlp`) | `publishedAt` ISO timestamp | `youtube-api-terms` | Quota-aware (`requestsPerMinute: 120`, `maxConcurrency: 2`) |

### Compliance Rules for Extended Connectors
- **SEC EDGAR:** Rejects configuration without a valid contact email (`userAgentEmail`) so every request carries an explicit SEC-compliant `User-Agent` header.
- **Stack Exchange:** Explicitly stamps `CC BY-SA 4.0` into both `DiscoveredResource.metadata.license` and `FetchedResource.metadata.license` so downstream dataset licensing and attribution remain intact.
- **YouTube Data API v3:** Uses official `googleapis.com/youtube/v3` endpoints (`channels`, `playlistItems`, `videos`, `captions`) for video metadata and authorized captions only. Informal transcript scraping and `yt-dlp` execution are strictly prohibited.

---

## REJECTED Sources (Do Not Implement)

The following sources are explicitly **REJECTED** from OriginZero connector support due to the lack of a compliant public API for authorized bulk ingestion or terms-of-service / anti-scraping restrictions:

- **Twitter / X scraping** — rejected: no compliant public API for bulk fetch; do not implement.
- **LinkedIn** — rejected: no compliant public API for bulk fetch; do not implement.
- **Instagram** — rejected: no compliant public API for bulk fetch; do not implement.
- **Facebook** — rejected: no compliant public API for bulk fetch; do not implement.
- **TikTok** — rejected: no compliant public API for bulk fetch; do not implement.

Any pull request or feature request attempting to add scraper-based adapters for the rejected platforms above must be rejected at review time.
