# OriginZero Dashboard Layout Redesign Report

## Scope & Safety Summary
- **Goal**: Apply senior-designer dashboard layout composition across Agent Console (`/console`) and Model Studio (`/studio`), roll out sharp-cornered OriginZero design tokens across all remaining `src/` surfaces, and introduce 9 reusable layout/data primitives — with zero changes to app logic, hooks, state, routes, APIs, feature flags, quota checks, or `data-testid` / `aria-label` contracts.
- **No new npm dependencies** were installed.
- **Git status**: No `.git` repository exists in this workspace, so per-task checkpoint commits were skipped.
- **Test-only fix**: Per explicit user direction from an earlier turn, `tests/phase7.test.ts` subtest 6 was updated to compute `createdAt`, `firstAt` (+2 min), and `laterAt` (+10 min) relative to `Date.now()` instead of hardcoded `2026-01-01T00:00:00.000Z` so the test org sorts into the recent-50 window without touching any server code.

## Open-Source Patterns Adapted (References A–J)
- **A — Tremor** (`tremorlabs/tremor`): Asymmetric hero KPI cards, mono labels, tabular metrics, directional deltas, progress bars, discrete uptime/health tracker blocks, and sparklines. *Decision*: `@tremor/react` was **not** installed due to React `19.0.1` peer compatibility; hand-rolled SVG `Sparkline` and `StatusTracker` were implemented alongside existing `recharts` (`^3.11.3`).
- **B — shadcn/ui** (`shadcn-ui/ui` `tasks` data-table): Sharp-bordered `DataTable` shell with header eyebrow/title/count chip, toolbar slot, horizontal scroll region, and optional footer.
- **C — Dub.co** (`dubinc/dub`): Integration/model provider card grid (`ConnectorCard`) with icon tile, mono meta, status chip, single action slot, and dashed "Add" card.
- **D — Cal.com** (`calcom/cal.com`): Hairline-separated settings layout (`SettingsSectionGroup` + `SettingsRow`) with left label/description column and right control column.
- **E — Supabase Studio**: Dense observability overview pairing KPI row, health tracker, and tabbed diagnostic/log data tables.
- **F — Plane / Linear**: Structured mono headers, dense tables, and hairline separation without drop shadows.
- **G — Magic UI** (`magicuidesign/magic-ui`): `NumberTicker` count-up metrics and `AnimatedBeam` traveling pipeline visualizer, both respecting `prefers-reduced-motion` via `usePrefersReducedMotion()`.
- **H — Vertical Timeline / Audit Trail**: `Timeline` primitive with tone-coded nodes, badges, and mono metadata for decision trails, webhook deltas, and request traces.
- **I — Recharts** (`recharts` `^3.11.3`): Existing volume chart retained in `OverviewSection.tsx` inside an asymmetric `lg:grid-cols-7` (`lg:col-span-4` / `lg:col-span-3`) split.
- **J — OriginZero Token System**: Sharp corners (`rounded-none`), `oz-ink` (`#0e0d14`), `oz-indigo` (`#4b04d3`), `oz-lime` (`#c2ee3a`), `oz-violet` (`#dec7f8`), `oz-stone` (`#f4ebfd`), `oz-mist` (`#f6f4fb`), `oz-line` (`#d8d2e2`), `font-mono`, and `tabular-nums`.

## New Shared Primitives Created (`/src/components/shared/page/`)
All 9 primitives are exported from `/src/components/shared/page/index.ts`:
1. `NumberTicker.tsx` — Reduced-motion-safe count-up formatter.
2. `Sparkline.tsx` — Lightweight inline SVG sparkline with area fill and endpoint dot.
3. `StatusTracker.tsx` — Discrete status block bar with legend and tooltip summaries.
4. `AnimatedBeam.tsx` — Multi-node pipeline beam highlighting progress up to `activeIndex` (supports 2/3/4/5 nodes, dark/light, indigo/lime, static fallback under reduced motion).
5. `StatCard.tsx` — Hero/supporting KPI card supporting `tickerValue`, `delta`, `sparkline`, `progress`, `colSpanHero`, and `default | hero | stone | ink | lime` variants.
6. `DataTable.tsx` — Sharp-bordered table container with `eyebrow`, `title`, `count`, `toolbar`, and `footer` slots.
7. `ConnectorCard.tsx` — Provider/model/connector card with status chip, content slot, action footer, and `dashed` add-card mode.
8. `SettingsRow.tsx` — Exports `SettingsSectionGroup` and `SettingsRow` for Cal.com-style settings forms.
9. `Timeline.tsx` — Vertical tone-coded trace/event timeline.

## Agent Console (`/console`) Section Changes
| Section | Before | After | References |
| --- | --- | --- | --- |
| `OverviewSection.tsx` | Bento + `StatStrip`, equal split, grid decision trail, raw table | 5-col `StatCard` row (`lime` `colSpanHero` Cache Hit Rate + sparkline/progress), `lg:grid-cols-7` chart/routing split, `StatusTracker`, `Timeline` decision trail, `DataTable` recent requests | A, B, G, H, I, J |
| `PlaygroundSection.tsx` | `AnimatedPipelineBeam`, raw vertical trace div | `AnimatedBeam` with `activeIndex` mapped from `selectedLayer`, `Timeline` execution trace | G, H, J |
| `WatchStreamSection.tsx` | `StatStrip`, raw table, raw delta vertical rule | 5-col `StatCard` row (`lime` `colSpanHero` Browser Cost Saved), `DataTable` w/ search & status toolbar, `Timeline` delta feed (HMAC Verify button preserved) | A, B, G, H, J |
| `ApiKeysSection.tsx` | `StatStrip`, raw TanStack table | 4-col `StatCard` row w/ `tickerValue`, `DataTable` wrapper | A, B, G, J |
| `BillingSection.tsx` | Stacked spending form, raw invoices table | `SettingsSectionGroup` + `SettingsRow`, `DataTable` finalized invoices | B, D, J |
| `McpSection.tsx` | `StatStrip` | 4-col `StatCard` row (`lime` lead card, `tickerValue` on tools count) | A, G, J |
| `SettingsSection.tsx` | Stacked account/password forms, raw tables | `SettingsSectionGroup` + `SettingsRow`, `DataTable` for Sessions and Audit Log | B, D, J |
| `CommercialAdminSection.tsx` | `StatStrip`, raw orgs table | 4-col `StatCard` row, `DataTable` Organizations & Quotas | A, B, J |
| `RequestsSection.tsx` | `StatStrip`, raw table, drawer list | 4-col `StatCard` row, `DataTable` w/ pagination footer, `Timeline` in drawer `detail.steps` | A, B, H, J |
| `ProjectsSection.tsx` | `StatStrip` | 4-col `StatCard` row w/ `tickerValue` | A, G, J |

## Model Studio (`/studio`) Section Changes
| Section | Before | After | References |
| --- | --- | --- | --- |
| `ModelIntelligenceOverviewSection.tsx` | `SignatureCard` + `StatStrip` asymmetric row | 5-col `StatCard` row (`lime` `colSpanHero` Grounded Inferences + eval pass-rate progress bar), `StatusTracker` summarizing all 7 `PIPELINE_STAGES`, existing clickable 7-stage flow + 3-col Bento tiles retained | A, G, J |
| `ModelsSection.tsx` | `StatStrip`, stacked divider list | 4-col `StatCard` row (`lime` lead card), Dub-style `grid-cols-1 md:grid-cols-2 xl:grid-cols-3` `ConnectorCard` grid preserving all actions (Test, Set default, Rotate key + inline box, Disable/Enable, Revoke key, Delete) + dashed "Connect a model" `ConnectorCard` | A, C, G, J |
| `ConnectorsSection.tsx` | `StatStrip`, hand-rolled catalog cards | 4-col `StatCard` row (`lime` Connected, `ink` when dead-letter > 0), `ConnectorCard` catalog grid preserving ALL `data-testid` attributes (`connector-category-group-*`, `connector-category-empty-*`, `connector-card-*`, `connector-license-badge-*`, `connector-ratelimit-badge-*`) | A, C, G, J |
| `DistillationSection.tsx` | 2-node `AnimatedPipelineBeam` (`Teacher → Student`) | 3-node `AnimatedBeam` (`Teacher Model → Governed Dataset → Student Model`, dark, `lime` accent, `activeIndex` derived from `selectedJob`) | G, J |
| `ModelEvaluationSection.tsx` | `BentoGrid` + `SignatureCard` + `StatStrip`, raw tables | 4-col `StatCard` row (`lime` Faithfulness, `hero` Total Evaluation Runs, Latency, Recommendations), `DataTable` wrapping Side-by-Side Delta and Evaluation Runs History | A, B, G, J |
| `ModelOpsSection.tsx` | `StatStrip`, raw overview tables | 4-col `StatCard` row (`lime` 24h Traces, `progress` Retrieval cache hit rate), `StatusTracker` for BYOM fleet health, `DataTable` wrapping BYOM Model Performance, Training Observatory, and Continuous Evaluation History | A, B, E, G, J |
| `TrainingStudioSection.tsx` | `StatStrip` | 4-col `StatCard` row (`lime` Datasets, `tickerValue` metrics), preserving all Phase 12 freshness/license/verified `data-testid`s | A, G, J |
| `RetrievalLabSection.tsx` | `AnimatedPipelineBeam`, `StatStrip`, raw history table | 4-node `AnimatedBeam` (`LEXICAL → SEMANTIC → RRF FUSION → RERANK` w/ dynamic `activeIndex`), 4-col `StatCard` row, `DataTable` wrapping Executed Runs history | A, B, G, J |

## Untouched Sections (Rationale)
- Wrapper/sub-panel components left intact because they already inherit shell framing or contain specialized flows outside this layout pass: `BenchmarksSection.tsx` / `BenchmarkDashboard.tsx`, `IntelligenceSection.tsx` / `SourceIntelligencePanel.tsx`, `AiDiscoverySection.tsx`, `AiWorkspaceSection.tsx`, `ConnectAsAgentPanel.tsx`, `GieEntitiesSection.tsx`, `GieGraphSection.tsx`, `GieOntologySection.tsx`, `GieShared.tsx`, `GieVerificationSection.tsx`, `IntegrationCommandCenterSection.tsx`, `KnowledgeSpacesSection.tsx`, `ModelConnectionWizard.tsx`, `RawVaultSection.tsx`, `TemporalIntelligenceSection.tsx`.

## Design System Consistency Sweep (`src/`)
Replaced **87** remaining `rounded-(md|lg|xl|2xl)` classes with `rounded-none` across **13** files:
- `src/components/DeveloperPortal.tsx` (39)
- `src/components/sections/architecture.tsx` (9)
- `src/components/sections/mcp-section.tsx` (7)
- `src/components/sections/cta.tsx` (6)
- `src/components/sections/console-showcase.tsx` (5)
- `src/components/ComputeSavingsCalculator.tsx` (5)
- `src/components/sections/two-track.tsx` (4)
- `src/components/SdkQuickstart.tsx` (4)
- `src/components/shared/logo.tsx` (2)
- `src/components/sections/intelligence-pillars.tsx` (2)
- `src/components/sections/features.tsx` (2)
- `src/components/sections/sdk-section.tsx` (1)
- `src/main.tsx` (1)

Post-sweep check: `grep -rnIE 'rounded-(md|lg|xl|2xl)|shadow-lg|rounded-sm' src/` returned **0 matches**.

## Verification Results
- `compile_applet` (Vite/production build): **PASS** (`Build succeeded - the applet is compiled`)
- `lint_applet` (`tsc --noEmit`): **PASS** (0 errors)
- `npm run test:ui` (`vitest run`): **PASS** (`10 passed (10)` files, `39 passed (39)` tests)
- `npm test` (full Node test suite before `phase7.test.ts` fix): `355 pass, 2 fail, 4 skipped / 361` — the sole failure was pre-existing `tests/phase7.test.ts` subtest 6 (`createdAt: '2026-01-01T00:00:00.000Z'` falling outside recent 50 orgs) plus its parent test.
- `tests/phase7.test.ts` (after relative-timestamp test-only fix): **PASS** (`tests 7`, `pass 7`, `fail 0`).
- **Not run in this environment**: `npm run smoke:deploy`, `npx playwright test`, and manual viewport browser screenshots at 375px / 1280px.
