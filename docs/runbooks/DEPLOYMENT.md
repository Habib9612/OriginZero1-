# Deployment Runbook

Production release, migration ordering, verification, and rollback steps. See also [`docs/DEPLOY.md`](../DEPLOY.md).

## 1. Pre-Deploy Checks

```bash
npm run lint          # tsc --noEmit (must exit 0)
npm test              # Full server test suite
npm run test:ui       # UI component & shell suite
npm run build         # Production Vite + server build
```

Confirm required production secrets are set before enabling `ORIGINZERO_PRODUCTION_STRICT=true`:
- `ORIGINZERO_SESSION_SECRET`, `ORIGINZERO_API_SECRET`, `ORIGINZERO_ADMIN_KEY`, `ORIGINZERO_MODEL_ENCRYPTION_KEY`
- `DATABASE_URL` (PostgreSQL), `ORIGINZERO_PUBLIC_URL`, `ORIGINZERO_CORS_ORIGINS`

## 2. Migration Ordering

1. **Back up** the database prior to deploying a new schema migration.
2. Migrations run **automatically inside transactions** at startup (`server/db/postgresMigrations.ts`, currently through version `031_lifecycle_analytics_waitlist_referrals`).
3. Always ship **expand-before-contract** migrations (additive columns/tables first; never drop columns still read by the previous container).

## 3. Deploy Steps

```bash
# Push to release branch (CI builds & runs checks)
git push origin main

# Or build & deploy container directly
docker build -t originzero:$(git rev-parse --short HEAD) .
docker compose -f docker-compose.prod.yml up -d --build app
```

## 4. Post-Deploy Health Verification

```bash
curl -fsS https://<APP_HOST>/api/health
curl -fsS https://<APP_HOST>/api/ready
curl -fsS https://<APP_HOST>/api/public/config
curl -fsS https://<APP_HOST>/sitemap.xml | head -n 5
curl -fsS https://<APP_HOST>/robots.txt
```

Verify a synthetic smoke test passes against `/api/auth/me` (returns 401 JSON when unauthenticated) and check `Platform Analytics` in the admin console.

## 5. Rollback

```bash
# Docker Compose rollback
docker tag originzero:<PREV_TAG> originzero:latest
docker compose -f docker-compose.prod.yml up -d app

# Cloud Run rollback
gcloud run revisions list --service=originzero
gcloud run services update-traffic originzero --to-revisions=<PREV_REVISION>=100
```

Confirm `/api/ready` returns `200 OK` after rollback.
