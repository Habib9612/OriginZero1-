# OriginZero Commercial Onboarding & Activation Guide

OriginZero provides a self-service customer onboarding and product activation workflow across all infrastructure layers (Organizations, API Keys, Raw Vault, Connectors, BYOM Models, Retrieval, and Billing).

## 10-Step Onboarding Journey

Progress is derived automatically from live platform database records plus optional milestone events tracked via `GET /api/commercial/onboarding` and `POST /api/commercial/onboarding/events`.

| Step | Key | Title | Completion Criteria |
| --- | --- | --- | --- |
| 01 | `register_account` | Register Account | Workspace login registered |
| 02 | `verify_email` | Verify Email | Account email verified (`email_verified = 1`) |
| 03 | `create_organization` | Create Organization | Isolated tenant organization record exists |
| 04 | `create_project` | Create First Project | At least one project created (`projects`) |
| 05 | `choose_plan` | Choose Subscription Plan | Subscription tier confirmed (`PRO`+) or plan milestone selected |
| 06 | `generate_api_key` | Generate API Key | At least one non-revoked API key (`api_keys`) |
| 07 | `connect_source` | Connect Data Source or Vault | Document in Raw Vault (`mi_raw_artifacts`), Space, or external connector (`mi_connectors`) |
| 08 | `configure_model` | Configure AI Model (BYOM) | Model configuration registered (`mi_model_configs`) |
| 09 | `first_api_request` | **Make First Successful API Request** *(Primary Milestone)* | At least one live retrieval or metered execution (`retrieval_history` or `mi_usage_events`) |
| 10 | `evidence_response_viewed` | Inspect Evidence-Backed Response | Grounded workspace citation or retrieval response verified |

## Activation Definition

A workspace flips to `activated: true` immediately upon completing step `09` (`first_api_request`). Both `POST /api/retrieve` and `POST /api/commercial/usage/events` automatically advance onboarding activation without duplicating events.

## Self-Service Email Verification

- Registration (`POST /api/auth/register`) generates an opaque time-bounded verification token and dispatches via Resend (`RESEND_API_KEY`) when configured, or emits test/local token hooks (`onDispatchAuthToken`).
- Customers verify via `POST /api/auth/verify-email` or resend from the console banner (`POST /api/auth/resend-verification`).
- Unverified sessions cannot mutate billing profiles, create API keys, or trigger metered operations (`EMAIL_VERIFICATION_REQUIRED`).
