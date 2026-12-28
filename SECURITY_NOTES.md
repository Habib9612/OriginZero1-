# Security Scanning & Verification Notes

This document tracks security scanner results, container hardening choices, and items requiring verification in full CI/Docker environments.

## Tool Availability in Sandbox Container

| Tool | Status in Sandbox | Verification Method |
|---|---|---|
| `actionlint` | Binary unavailable | Manual review of `.github/workflows/ci.yml` and `.github/workflows/gitleaks.yml` |
| `hadolint` | Binary unavailable | Manual Hadolint-rule audit of `Dockerfile` and `python-engine/Dockerfile` |
| `docker` / `docker compose` | Binary unavailable | Static inspection of `docker-compose.yml` networks, `expose`/`ports`, and GPU reservation |
| `trivy` | Binary unavailable | Configured as blocking CI job (`aquasecurity/trivy-action@master`, `CRITICAL,HIGH`, `exit-code: '1'`) |
| `osv-scanner` | Binary unavailable (npm `osv-scanner@0.0.1` is not the official Go binary) | Run official `osv-scanner -r .` in CI/local env; `npm audit` requires `package-lock.json` (repo uses `bun.lock`) |
| `act` | Binary unavailable | Not runnable locally without Docker |

## Findings & Mitigations

1. **`python-engine/Dockerfile` ran as `root` and had no `HEALTHCHECK` (Hadolint/Trivy DS002)**
   - **Fixed:** Added non-root system user `ozpython` (UID/GID 1001), `COPY --chown=ozpython:ozpython`, `USER ozpython`, and a stdlib Python `HEALTHCHECK` against `http://127.0.0.1:8000/health`. Removed `curl` from the runtime image.
   - Zero runtime outbound network needs are preserved; the `python-engine` compose service attaches only to `originzero_internal` (`internal: true`).

2. **`docker-compose.yml` service isolation**
   - `python-engine`: `expose: ["8000"]`, no host `ports:`, `networks: [originzero_internal]` only.
   - `llamafactory`: `expose: ["8001"]`, no host `ports:`, `networks: [originzero_internal]` only, declares NVIDIA GPU reservation (`deploy.resources.reservations.devices`).
   - `litellm`: `expose: ["4000"]`, no host `ports:` exposed to host. Attached to `originzero_egress` and `originzero_internal` because the LiteLLM proxy forwards requests to upstream model provider APIs when `LITELLM_ENABLED=true` (profile-gated, off by default).

3. **Dependency CVE audit (`bun.lock` vs `package-lock.json`)**
   - `npm audit` could not run without a `package-lock.json` (`ENOLOCK`); this repository uses `bun.lock` as its lockfile.
   - Blocking `trivy` filesystem scan (`CRITICAL,HIGH`, `exit-code: '1'`) is wired into `.github/workflows/ci.yml` so every PR/push fails if fixable or unmitigated high/critical CVEs appear in `bun.lock`, `package.json`, or `python-engine/requirements.txt`.

4. **TypeScript 7.0 tooling compatibility**
   - `package.json` uses `typescript@7.0.2`. Both `typescript-eslint@8.77.0` and `dependency-cruiser@18.9.1` explicitly do not yet support TS 7.0 APIs (tracking TS >=7.1). `typescript` was intentionally NOT downgraded to avoid altering the repo's build/typecheck behavior.
   - `eslint.config.mjs` (including `eslint-plugin-react-refresh`) and `.dependency-cruiser.cjs` (including `no-ui-to-server`) are configured and ready. A direct Node import-graph scan across 340 source files confirmed **0 `src/ -> server/` imports** and **0 runtime circular dependencies**.
