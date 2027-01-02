# OriginZero Secrets Rotation Runbook

All secrets are loaded strictly from server-side environment variables (never exposed to browser bundles or logged in plaintext).

## 1. Secret Inventory & Blast Radius

| Secret | Purpose | Blast Radius if Rotated Immediately | Downtime |
| :--- | :--- | :--- | :--- |
| `ORIGINZERO_MODEL_ENCRYPTION_KEY` | AES-256-GCM master key encrypting BYOM provider keys and connector secrets | **High if rotated without versioning.** Handled safely via key-id (`kid`) envelopes + `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY` fallback. | **Zero downtime** (follow procedure below) |
| `ORIGINZERO_ADMIN_KEY` | Admin bearer key for `/metrics`, `/api/admin/keys`, `/api/db/backup` | Admin scripts and monitoring scrapers using the old key receive `401`/`403` until updated. | Rolling restart |
| `ORIGINZERO_SESSION_SECRET` | Signs customer session cookies/tokens | All active customer dashboard sessions are invalidated; users must sign in again. | Rolling restart |
| `ORIGINZERO_API_SECRET` | HMAC secret for tenant API key hashing | Existing tenant API keys fail verification unless re-issued (avoid frequent rotation). | Coordinate with tenants |
| `STRIPE_SECRET_KEY` | Stripe Checkout / Billing Portal API calls | Billing actions fail until new key is live; rotate via Stripe dashboard rolling key window. | Zero downtime |
| `STRIPE_WEBHOOK_SECRET` | Verifies Stripe webhook HMAC signatures | Webhooks return `400` if mismatched; update Stripe endpoint secret in lockstep. | Brief window |
| `RESEND_API_KEY` | Transactional email verification / notifications | Verification emails fail closed until updated. | Zero downtime |
| `GEMINI_API_KEY` | Optional Gemini-powered features (off by default unless configured) | Gemini calls fail until updated. | Zero downtime |
| `DATABASE_URL` | PostgreSQL connection string / credentials | DB queries fail if old password revoked before app restarts with new URL. | Zero downtime (dual DB role) |
| `VALKEY_URL` | Valkey/Redis cache & async ingest queue URL | Cache misses / async ingest fallback until reconnect. | Zero downtime |
| `PYTHON_SERVICE_TOKEN` | Shared secret header (`X-OriginZero-Python-Token`) between Node and `python-engine` | Sidecar extraction/LoRA requests return `401` until both services share the new token. | Coordinated restart |
| `BROWSER_SERVICE_TOKEN` | Shared secret for remote browser renderer (LIVE tier) | LIVE browser renders fail until both services match. | Coordinated restart |

## 2. Key-Versioned Encryption (`ORIGINZERO_MODEL_ENCRYPTION_KEY`)

Both `CredentialVault` (`server/model-intelligence/models/credentialVault.ts`) and `ConnectorSecretCrypto` (`server/model-intelligence/connectors/connectorSecretCrypto.ts`) encrypt secrets with a versioned AES-256-GCM envelope:

- Format stored in `ciphertext_b64`: `v2:<kid>:<base64Ciphertext>`
- Legacy unversioned rows (raw base64) remain fully readable during migration.
- On decrypt, OriginZero selects the candidate key matching `<kid>` (`ORIGINZERO_MODEL_ENCRYPTION_KEY_ID` or `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID`), falling back to the alternate configured key if needed.

### Zero-Downtime Rotation Order

1. **Generate the new key and stage the old key as previous**:
   ```bash
   npx tsx server/config/provisionSecrets.ts --rotate=ORIGINZERO_MODEL_ENCRYPTION_KEY
   ```
   (Raw secret values are **never** printed to stdout. In production, update your secret manager / Infisical instead of a local `.env` file: move old value to `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY`, old ID to `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID`, set new primary key, new `ORIGINZERO_MODEL_ENCRYPTION_KEY_ID`, and increment `ORIGINZERO_MODEL_ENCRYPTION_KEY_VERSION`.)
2. **Deploy / restart OriginZero** so all running instances hold both the primary and previous keys in memory.
3. **Verify health**: confirm `GET /api/ready` returns `200`.
4. **Dry-run the re-encryption migration**:
   ```bash
   npx tsx scripts/reencrypt-credentials.ts --dry-run
   ```
5. **Apply re-encryption**:
   ```bash
   npx tsx scripts/reencrypt-credentials.ts
   ```
   Confirm `failed: 0` in the JSON summary for both `modelCredentials` and `connectorCredentials`.
6. **Verify zero pending rows** by re-running `--dry-run` (must report `migrated: 0`).
7. **Remove** `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY` and `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY_ID` from the environment and perform a final rolling restart.

### Rollback
If step 4 or 5 reports failures, **do not** remove `ORIGINZERO_MODEL_ENCRYPTION_PREVIOUS_KEY`. Existing rows remain decryptable under the previous key while you inspect the failing key configuration.

## 3. Rotating Other Secrets

Use `provisionSecrets.ts --rotate=<KEY_NAME>` to generate fresh CSPRNG values for internal secrets:

```bash
npx tsx server/config/provisionSecrets.ts --rotate=ORIGINZERO_ADMIN_KEY
npx tsx server/config/provisionSecrets.ts --rotate=PYTHON_SERVICE_TOKEN
npx tsx server/config/provisionSecrets.ts --rotate=ORIGINZERO_SESSION_SECRET
```

Then deploy the new secret to your secret manager, restart OriginZero (and `python-engine` for `PYTHON_SERVICE_TOKEN`), verify `GET /api/ready`, and revoke the old credential at the upstream provider.
