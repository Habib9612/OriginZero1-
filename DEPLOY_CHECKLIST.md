# OriginZero Production Deployment Checklist

Never commit `.env`, `data/*.db`, or raw secret values to GitHub.

## 1. Required Runtime Secrets (Cloud Run / AI Studio Environment Variables or Infisical)

Generate fresh values locally via `npm run secrets:generate` (writes only to gitignored `.env`) or inject them in your Cloud Run / Infisical dashboard:

- `NODE_ENV=production`
- `ORIGINZERO_REQUIRE_API_KEY=true`
- `ORIGINZERO_SESSION_SECRET` (minimum 32-byte random hex)
- `ORIGINZERO_API_SECRET` (minimum 32-byte random hex — used for HMAC-SHA256 API key hashing)
- `ORIGINZERO_API_SECRET_PREVIOUS` (optional comma-separated previous secrets during zero-downtime rotation)
- `ORIGINZERO_ADMIN_KEY` (minimum 32-byte random token, e.g. `oz_admin_...` — required for `/api/health` -> `adminConfigured: true` and `POST /api/keys`)
- `ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN` (optional, default `120`)
- `PYTHON_SERVICE_TOKEN` (32-byte shared token if Python sidecar is enabled)
- `BROWSER_SERVICE_TOKEN` (32-byte shared token if remote browser worker is enabled)

## 2. Optional Hosted Infisical Universal Auth

If using Hosted Infisical Cloud (`https://app.infisical.com`) instead of platform-native secrets:

- `INFISICAL_CLIENT_ID`
- `INFISICAL_CLIENT_SECRET`
- `INFISICAL_PROJECT_ID`
- `INFISICAL_ENV` (`prod`, `staging`, or `dev`; defaults automatically from `NODE_ENV`)
- `INFISICAL_SECRET_PATH` (default `/`)
- `INFISICAL_SITE_URL` (default `https://app.infisical.com`)

Push locally provisioned secrets into Infisical:

```bash
npm run secrets:generate -- --push-infisical
```

## 3. Optional Transactional Waitlist Email (Resend)

Waitlist submissions persist fail-safe without Resend (`emailQueued: false`). To enable welcome emails:

- Verify your sending domain in the Resend dashboard
- Configure `RESEND_API_KEY` (re-issue/rotate if previously pasted in chat)
- Configure `RESEND_FROM_EMAIL` (for example `OriginZero <noreply@yourdomain.com>`)
- Optional: `RESEND_REPLY_TO`

## 4. Verification After Deploy

```bash
curl -sS https://originzero.ai.studio/api/health
```

Expected production posture:
- `"environment": "production"`
- `"auth": { "requireApiKey": true, "adminConfigured": true }`
