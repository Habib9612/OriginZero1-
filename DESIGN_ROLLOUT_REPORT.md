# OriginZero Design System Rollout Report

## Scope & Constraints
- **Visual-only rollout**: No application logic, hooks order, API calls, routes, event handlers, conditional rendering conditions, or rewritten copy text were changed.
- **No `.git` repository**: This workspace has no `.git` directory, so checkpoint commits could not be created.
- **Zero new runtime dependencies**: `motion` (`^12.23.24`) was already installed in `package.json`; no component libraries or extra packages were added.
- **Design tokens**: Added `@theme inline` OriginZero brand utilities in `src/index.css` (`oz-ink`, `oz-indigo`, `oz-indigo-hover`, `oz-lime`, `oz-violet`, `oz-violet-soft`, `oz-stone`, `oz-mist`, `oz-white`, `oz-line`, `oz-muted`, `oz-muted-ink`, `oz-inverse-muted`) plus reduced-motion-safe `@keyframes oz-marquee`.
- **Corner geometry note**: The live landing page (`src/components/sections/*`, `.oz-marketing`) uses **0px (`rounded-none`)** corners across cards, buttons, dropdowns, segmented controls, and bento tiles rather than 20–28px rounding. All inner pages, auth screens, shared controls, and both dashboards match the live landing page's actual `0px` geometry.

## Shared Primitives Created (`src/components/shared/page/`)
- `useReducedMotion.ts` — `usePrefersReducedMotion` hook honoring `prefers-reduced-motion: reduce`.
- `SectionReveal.tsx` — `SectionReveal` (scroll-triggered for marketing pages) and `MountReveal` (mount-only for dashboards; no scroll animations inside dashboards).
- `PageHero.tsx` — `light` / `violet` / `ink` variants with breadcrumbs, eyebrow, responsive clamp headline, subline, sharp CTAs, and optional `aside`.
- `FeatureCard.tsx` — white/stone/ink/lime cards with tinted icon square, 2px hover lift, and indigo border focus/hover.
- `BentoGrid.tsx` — Magic UI `bento-grid` layout pattern adapted to OriginZero tokens (`rounded-none`, `oz-*`).
- `StatStrip.tsx` — Magic UI `marquee` pattern adapted with static fallback and `prefers-reduced-motion` support.
- `PageSection.tsx` — max-width `1552px` band container with alternating surface tones (`white`, `stone`, `indigo`, `ink`, `lime`).
- `EmptyState.tsx` — centered icon square + plain-English copy + sharp CTA.
- `AnimatedPipelineBeam.tsx` — Magic UI `animated-beam` SVG + `motion/react` horizontal flow visualizer (reduced-motion safe).
- `index.ts` — barrel export.

## Surface-by-Surface Before / After Summary

### Inner Marketing & Docs Pages (`src/components/pages/*`, `src/pages/TrustPage.tsx`)
All 14 files in `src/components/pages/` plus `src/pages/TrustPage.tsx` now use `PageHero`, `PageSection`, `SectionReveal`, `FeatureCard`, `BentoGrid`, sharp `rounded-none` geometry, and `oz-*` tokens with verbatim copy:
- `WebIntelligencePage.tsx` — added `PageHero`, `StatStrip`, and signature `AnimatedPipelineBeam` (`GHOST → LITE → EDGE → LIVE`).
- `ModelIntelligencePage.tsx` — added `PageHero`, `StatStrip`, and signature `AnimatedPipelineBeam` (6-stage data-to-model pipeline).
- `model-intelligence-workflow.tsx` — replaced legacy `#FAFAFA`, `#4A54B8`, `#161618`, `rounded-lg`, `rounded-2xl` with `oz-*` tokens and `rounded-none`.
- `TemporalIntelligencePage.tsx`, `PricingPage.tsx` (+ `pricing-cards.tsx`), `UseCasesPage.tsx`, `SecurityPage.tsx`, `TrustPage.tsx`, `LegalPage.tsx`, `ApiPage.tsx`, `McpPage.tsx`, `TypeScriptSdkPage.tsx`, `PythonSdkPage.tsx`, `ApiExplorerPage.tsx`, `CapabilityDetailPage.tsx` — unified hero, bands, cards, and sharp controls.
- `DocsPage.tsx` — added `PageHero`, replaced mobile chip bar, bottom sheet drawer, sticky sidebars, quickstart step badges, SDK cards, callouts, prev/next pagination, code blocks, and feedback buttons with `rounded-none` and `oz-*` tokens; active sidebar item matches the dashboard 4px indigo left bar pattern.

### Shared Controls & Auth
- `src/components/ui/button.tsx` — sharp `rounded-none` geometry and `oz-*` token variants (`default`, `accent`, `inverse`, `outline`, `outlineDark`, `secondary`, `ghost`, `link`).
- `src/components/shared/ProductSwitcher.tsx` — converted raw hex classes to `oz-*` tokens.
- `src/components/shared/tier-badge.tsx` — aligned default fallback to `oz-*` tokens while preserving semantic tier colors.
- `src/components/auth/CustomerAuthView.tsx` — restyled to `oz-marketing`, `oz-mist` canvas, sharp card/inputs, `oz-stone`/`oz-indigo` Agents header vs `oz-ink`/`oz-lime` Model Studio header; removed legacy `#0F766E` teal.
- `src/App.tsx` — replaced legacy `#0F766E` Model Studio loading spinner with `border-t-oz-indigo`.

### Dashboards (Sibling Shells)
- **Agent Console (`src/components/dashboard/ConsoleShell.tsx`)**:
  - White sidebar (`bg-oz-white border-r border-oz-line`), white top bar (`border-b border-oz-line`), `bg-oz-mist` main canvas.
  - Active nav item: light-violet background (`bg-oz-stone`), indigo text (`text-oz-indigo`), sharp 4px indigo left bar (`border-l-4 border-l-oz-indigo`).
  - Wrapped rendered section content in `<MountReveal key={section}>` (mount-only transition, no scroll animations).
  - Replaced all raw hex and `rounded-lg`/`rounded-xl` on alerts, skip links, buttons, and quota banners.
- **Model Studio (`src/components/studio/StudioShell.tsx`)**:
  - Identical sibling chrome to `ConsoleShell` (white sidebar, `border-oz-line`, `bg-oz-stone text-oz-indigo border-l-4 border-l-oz-indigo` active nav, white top bar, `<MountReveal key={section}>`).
  - Subtle Model Studio accent nuance: sharp `bg-oz-ink text-oz-lime` brand mark square and role/core badges.
  - Removed all legacy `#0F766E` / `#115E59` teal accents and `rounded-lg`/`rounded-xl` corners.
- **Dashboard Sections (`src/components/dashboard/sections/*`, `src/components/onboarding/*`)**:
  - Hand-rebuilt `OverviewSection.tsx`, `ModelIntelligenceOverviewSection.tsx`, `OnboardingChecklistCard.tsx`, and `GieShared.tsx` with `oz-*` tokens, sharp KPI cards, consistent tables, and sibling visual hierarchy (Recharts SVG props use `var(--color-oz-*)`).
  - Normalized all remaining 29 dashboard/onboarding section files strictly on classNames: **823** radius/token replacements + **175** remaining legacy color token replacements (zero logic or copy changes).
  - Conservative handling: Kept Recharts `<Bar dataKey="Comprehension" fill="#059669" />` semantic emerald green in `AiDiscoverySection.tsx` and semantic green/amber/red/sky status/tier indicators across badges and alerts.

## Consistency Audit Results
- Remaining `rounded-(md|lg|xl|2xl|3xl)` in rollout scope: **0**
- Remaining `#0F766E` teal anywhere in `src/`: **0**
- Inner pages missing `PageHero`: **0** (all 14 `src/components/pages/*.tsx` + `src/pages/TrustPage.tsx` include `PageHero`)
- Raw hex outside `src/index.css` token definitions in rollout scope: only semantic `#059669` Recharts bar fill in `AiDiscoverySection.tsx`
- Reduced motion: `SectionReveal`, `MountReveal`, `StatStrip` marquee, and `AnimatedPipelineBeam` all respect `prefers-reduced-motion: reduce`
- Responsive 375px layout: preserved existing mobile drawer/sheet bars, horizontal scroll wrappers on tables/tab bars, and `min-h-[40px]`/`[44px]` touch targets across shells, docs, and auth screens.

## Patterns & Attribution
- **Bento Grid** (`BentoGrid.tsx`): adapted from Magic UI `bento-grid` pattern, rewritten with OriginZero `0px` geometry and `oz-*` tokens.
- **Marquee** (`StatStrip.tsx`): adapted from Magic UI `marquee` pattern with CSS keyframes and reduced-motion pause/fallback.
- **Animated Beam** (`AnimatedPipelineBeam.tsx`): adapted from Magic UI `animated-beam` SVG gradient flow pattern using `motion/react`.
- **Reveal / Motion** (`SectionReveal.tsx`, `MountReveal`): built with `motion/react` (existing `motion` dependency).
