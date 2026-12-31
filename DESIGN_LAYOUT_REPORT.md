# OriginZero Dashboard Layout Redesign Report

## Scope & Safety Protocol
- **Visual-only pass**: Zero changes to hooks, state, effects, event handlers, API calls, routes, nav item IDs, section IDs, feature flags, or prop contracts passed to charts, tables, or forms.
- **Copy & test selectors preserved**: All user-facing strings, `aria-label`s, and `data-testid`s remain intact.
- **Zero new dependencies**: Built strictly with existing Tailwind v4 `oz-*` design tokens and `motion` (`^12.23.24`), respecting `prefers-reduced-motion`.
- **Git commits**: No `.git` directory exists in this workspace, so checkpoint commits were skipped.

---

## Shared Layout Primitives (`/src/components/shared/page/`)
All dashboards, auth views, and inner documentation pages compose from:
- `PageHero` (`variant: 'light' | 'violet' | 'ink'`, `compact` mode for dashboard headers, `subline`, `actions`)
- `SignatureCard` (high-emphasis lime/indigo/ink KPI cards, capped at 1–2 per section)
- `StatStrip` (`variant: 'light' | 'stone' | 'ink'`, `stats` array, `compact` mode)
- `SectionBand` (alternating white/stone/mist/ink architectural section wrappers)
- `BentoGrid`, `BentoItem`, `BentoTile` (responsive 2/3/12-column grids collapsing cleanly to 1 column at 375px)
- `EmptyState` (dashed architectural empty state with icon component type, copy, and optional action)
- `AnimatedPipelineBeam` (reduced-motion-safe 4-stage `GHOST → LITE → EDGE → LIVE` visualizer)
- `usePrefersReducedMotion`, `SectionReveal`, `MountReveal`, `FeatureCard`, `PageSection`
- Reduced-motion-safe `.oz-live-dot` / `@keyframes oz-live-pulse` in `/src/index.css`

---

## Agent Console (`/console`) — Before → After
- **`OverviewSection.tsx`**: Uniform card stack → compact hero, signature KPI pairing, alternating `SectionBand` rhythm.
- **`ProjectsSection.tsx`**: Soft borders, `brand-accent` links, `shadow-card` inspector → sharp `BentoTile` grid, `oz-indigo` actions, `border-oz-ink` inspector panel.
- **`ApiKeysSection.tsx`**: `brand-accent` inline edit/rotate actions → `oz-indigo` accents with crisp `rounded-none` table & badges.
- **`RequestsSection.tsx`**: `brand-accent` focus rings, opaque `bg-oz-ink` drawer backdrop, `shadow-obsidian` → `oz-indigo` focus states, translucent `bg-oz-ink/60` backdrop, sharp `border-l border-oz-ink bg-oz-white` drawer.
- **`IntegrationCommandCenterSection.tsx`**: `dark:` variants, `brand-accent` text, `shadow-xl` modal → light-only high-contrast amber/emerald badges, `oz-indigo` accents, `bg-oz-ink/60` modal with `border-oz-ink`.
- **`AiDiscoverySection.tsx`**: `brand-accent` icons/links/active eval cards → `oz-indigo` icons/links and `border-oz-indigo bg-oz-stone` active card.
- **`BenchmarksSection.tsx` & `BenchmarkDashboard.tsx`**: Legacy `surface`/`description`/`items`/`cols` & element-passed icon props fixed to `variant`/`subline`/`stats`/`columns` and component types; asymmetric lime `SignatureCard` + `StatStrip` + 2-col `BentoGrid` charts.
- **`IntelligenceSection.tsx` & `SourceIntelligencePanel.tsx`**: Fixed `PageHero` (`variant`/`subline`) and `StatStrip` (`variant`/`stats`) props; structured registry & telemetry layout.
- **`WatchStreamSection.tsx`**: Fixed `PageHero`, `StatStrip`, and `EmptyState` props (icon component types + button child); stone `StatStrip`, live pulse dot on active watches, vertical-rule delta provenance timeline.
- **`CommercialAdminSection.tsx`**: Fixed `PageHero` (`variant="ink"`, `subline`) and `StatStrip` (`variant="stone"`, `stats`); high-contrast admin operator console.
- **`PlaygroundSection.tsx`**: Fixed `PageHero` (`variant`/`subline`) and `AnimatedPipelineBeam` nodes (`detail`/`active` tied to resolved layer); removed `shadow-obsidian`; swapped all `brand-accent` → `oz-indigo`.
- **`McpSection.tsx`**: Fixed `PageHero` (`variant="ink"`, `subline`) and `StatStrip` (`variant="stone"`, `stats`); removed `shadow-card`/`shadow-float`; fixed opaque modal backdrop `bg-oz-ink` → `bg-oz-ink/60`; swapped all `brand-accent` → `oz-indigo`.
- **`BillingSection.tsx`**: Fixed `PageHero` (`variant`/`subline`); active plan card uses `border-oz-indigo bg-oz-stone`; swapped `brand-accent` → `oz-indigo`.
- **`SettingsSection.tsx`**: Fixed `PageHero` (`variant`/`subline`); removed all 8 `shadow-card` utilities in favor of crisp `border-oz-ink`/`border-border`; swapped all `brand-accent` → `oz-indigo`.

---

## Model Studio (`/studio`) — Before → After
- **`ModelIntelligenceOverviewSection.tsx`, `RetrievalLabSection.tsx`, `ModelsSection.tsx`, `DistillationSection.tsx`, `ConnectorsSection.tsx`, `AiWorkspaceSection.tsx`, `ConnectAsAgentPanel.tsx`**: Restructured with `PageHero`, `StatStrip`, `BentoGrid`, `SectionBand`, `EmptyState`, and sharp `oz-*` borders.
- **`RawVaultSection.tsx`**: Replaced `brand-accent` → `oz-indigo` and bare `rounded` buttons → `rounded-none`; sharp table/inspector split.
- **`KnowledgeSpacesSection.tsx`**: Replaced all 17 bare `rounded` controls/checkboxes/skeletons/preview blocks → `rounded-none` (with `accent-oz-indigo`).
- **`ModelConnectionWizard.tsx`**: Replaced all 5 bare `rounded` buttons/checkbox → `rounded-none` (`accent-oz-indigo`).
- **`GieShared.tsx`, `GieOntologySection.tsx`, `GieEntitiesSection.tsx`, `GieGraphSection.tsx`, `GieVerificationSection.tsx`**: Compact violet `PageHero`, stone `StatStrip`, sharp `bg-oz-ink text-oz-lime` tab bars, `border-oz-ink` tables & drawers, `border-l-4` review/contradiction accents, `EmptyState`.
- **`ModelEvaluationSection.tsx`**: Compact violet `PageHero`, paired lime + indigo `SignatureCard`s alongside stone `StatStrip` in 12-col `BentoGrid`, sharp tables & `bg-oz-ink/60` modals.
- **`TemporalIntelligenceSection.tsx`**: Compact light `PageHero`, stone `StatStrip`, sharp quick-capture/tab bar, `border-l-4 border-l-oz-indigo` monitor cards, fixed modal backdrop `bg-oz-ink` → `bg-oz-ink/60`.
- **`ModelOpsSection.tsx`**: Compact violet `PageHero`, stone `StatStrip` (fixed `accent` prop to boolean), sharp health/cost/training/eval tables, fixed modal & removed `brand-accent`.
- **`TrainingStudioSection.tsx`**: Compact violet `PageHero`, stone `StatStrip`, sharp tablist & dataset cards (`border-l-4 border-l-oz-indigo bg-oz-stone`), preserved all Phase 12 verification/freshness badges & `data-testid`s, replaced remaining bare `rounded` utilities and `brand-accent` badge with `rounded-none` and `oz-indigo`.

---

## Auth, Shells & Inner Pages
- **`CustomerAuthView.tsx`**: Verified already using `oz-marketing`, `bg-oz-mist`, centered sharp card, product-aware eyebrow (`bg-oz-ink text-oz-lime` for models, `bg-oz-stone text-oz-indigo` for agents).
- **`ConsoleShell.tsx` & `StudioShell.tsx`**: Verified sharp `rounded-none`, `border-l-4 border-l-oz-indigo` active nav, `MountReveal`, mobile drawer.
- **`DocsPage.tsx`**: Verified 3-column sticky sidebar + reading column + mobile chip bar/drawer with violet `PageHero`; replaced `shadow-2xl` on mobile drawer with `border-t-2 border-oz-ink`.

---

## Consistency Audit Results
Grep across `src/components/dashboard`, `src/components/studio`, `src/components/BenchmarkDashboard.tsx`, `src/components/SourceIntelligencePanel.tsx`, `src/components/auth`, and `src/components/pages`:
- `rounded-(sm|md|lg|xl|2xl|3xl)` / bare `rounded`: **0** matches
- `shadow-(sm|md|lg|xl|2xl|card|subtle|float|obsidian)`: **0** matches
- `brand-accent`: **0** matches
- `dark:`: **0** matches
- Raw `#hex` colors: **0** matches
- Legitimate exceptions kept (`rounded-full` circular loading spinners only):
  - `src/components/dashboard/sections/RawVaultSection.tsx:663`
  - `src/components/dashboard/sections/GieShared.tsx:119`
  - `src/components/dashboard/ConsoleShell.tsx:636`
  - `src/components/studio/StudioShell.tsx:675`

---

## Verification Summary
| Check | Result |
|---|---|
| `compile_applet` (production build) | **PASS** |
| `lint_applet` (`tsc --noEmit`) | **PASS** (0 errors) |
| `npm run test:ui` (`vitest run`) | **PASS** (10/10 files, 39/39 tests) |
| `npm test` (server/integration tests) | **PASS** (357 pass, 0 fail, 4 skipped / 361 total) |
| `npm run smoke:deploy` / `npx playwright test` | Not run in this session |
