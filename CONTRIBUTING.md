# Contributing to OriginZero

Thanks for contributing! Please follow the setup and verification workflow below.

## Prerequisites

- **Node.js 22+** (required for the native TypeScript test runner and SQLite support)
- **Bun** (lockfile: `bun.lock`) or **npm**
- Optional: **PostgreSQL 16** (with `pgvector` for vector retrieval tests) and **Valkey/Redis** (for async ingestion)

## Local Setup

```bash
bun install --frozen-lockfile   # or npm install
cp .env.example .env            # configure local values; never commit .env
npm run dev                     # starts Express + Vite dev server on port 3000
```

## Development Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start dev server (`tsx server.ts`) |
| `npm run typecheck` | Run TypeScript type check (`tsc --noEmit`) |
| `npm run lint` | Alias for `tsc --noEmit` (used in CI) |
| `npm run lint:eslint` | Run ESLint across TypeScript and React files |
| `npm run format` | Format files with Prettier (avoid unrelated mass-reformats in PRs) |
| `npm test` | Run all `tests/*.test.ts` suites (PG live tests skip unless configured) |
| `npm run test:postgres` | Run live PostgreSQL integration suites (`ORIGINZERO_TEST_POSTGRES_URL`) |
| `npm run test:mcp` | Run MCP smoke test script |
| `npm run build` | Build frontend (`vite build`) and server bundle (`npm run build:server`) |
| `npm run build:server` | Bundle `server.ts` into `dist-server/server.mjs` |

## Conventions

- Keep pull requests focused and avoid committing build artifacts (`dist/`, `dist-server/`), logs, SQLite files, or secrets.
- Every database change must preserve strict `tenant_id` scoping and work across both SQLite and PostgreSQL drivers.
- Gate experimental or high-impact subsystems behind explicit environment flags.
- Run `npm run typecheck`, `npm test`, and `npm run build` before opening a PR.
