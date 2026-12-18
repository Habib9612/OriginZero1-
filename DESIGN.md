---
name: OriginZero Design System
version: 1.0.0
platform: web
framework: React + TypeScript + Tailwind CSS v4
reference_specs:
  - https://github.com/google-labs-code/design.md
  - https://github.com/google-labs-code/stitch-skills
  - https://github.com/google-gemini/demolab
  - https://developer.chrome.com/docs/modern-web-guidance
  - https://github.com/ChromeDevTools/chrome-devtools-mcp
tokens:
  colors:
    background: "#ffffff"
    foreground: "#090d16"
    card: "#ffffff"
    card_foreground: "#090d16"
    secondary: "#f8fafc"
    muted: "#f1f5f9"
    muted_foreground: "#525d73"
    primary: "#090d16"
    primary_foreground: "#ffffff"
    brand_accent: "#4f46e5"
    brand_accent_hover: "#4338ca"
    brand_glow: "rgba(79, 70, 229, 0.12)"
    obsidian: "#090d16"
    obsidian_code: "#060913"
    obsidian_elevated: "#111827"
    obsidian_header: "#0b101e"
    obsidian_border: "#1b2438"
    border: "#e2e8f0"
    border_subtle: "#f1f5f9"
    input: "#cbd5e1"
    ring: "#4f46e5"
    success: "#059669"
    warning: "#d97706"
    destructive: "#dc2626"
    tier_ghost: "#059669"
    tier_lite: "#4f46e5"
    tier_edge: "#334155"
    tier_live: "#090d16"
  typography:
    display: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
    heading: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif'
    sans: '"DM Sans", ui-sans-serif, system-ui, sans-serif'
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace'
  radius:
    base: "0.625rem"
    sm: "0.375rem"
    md: "0.53125rem"
    lg: "0.625rem"
    xl: "0.78125rem"
    "2xl": "1rem"
  layout:
    container_max_width: "78rem"
    header_height: "4rem"
    console_topbar_height: "3.5rem"
    console_sidebar_width: "16rem"
---

# DESIGN.md — OriginZero Architectural Design System

This specification documents OriginZero's established visual identity, component architecture, and modern web engineering standards. It preserves all existing brand, copy, palette, and routing decisions and serves as the authoritative reference for future OriginZero interfaces (including Research, Intelligence, and Console workspaces).

---

## 1. Overview (Brand & Style)

OriginZero presents a **crisp architectural light-first aesthetic** inspired by high-craft developer infrastructure platforms:

- **Primary Visual Philosophy**: Expansive pure white canvas (`#ffffff`), high-contrast obsidian ink (`#090d16`), subtle slate structural surfaces (`#f8fafc`), and disciplined **Signal Indigo** (`#4f46e5`) highlights reserved strictly for primary actions, active links, tier telemetry emphasis, and focused form controls.
- **Dark-Frame Code Isolation**: Code editors, cURL payloads, MCP server configurations, and terminal readouts sit inside high-contrast obsidian surfaces (`#060913` / `#090d16`) framed by `#1b2438` borders—creating clear visual separation between marketing/console prose and executable payloads without tinting the page background.
- **Architectural Precision**: Structural hierarchy relies on `1px` hairline borders (`#e2e8f0`), divided multi-column cells (`divide-x divide-border`), subtle architectural coordinate grids (`bg-grid-architecture`), and tabular numeric readouts rather than heavy gradients or decorative pill clutter.

---

## 2. Colors

All color tokens originate from `src/index.css`:

### Light Canvas & Ink Tokens
| Token | Hex / Value | Semantic Role |
|---|---|---|
| `--background` | `#ffffff` | Main page canvas (`bg-white` / `bg-background`). Must remain crisp white. |
| `--foreground` | `#090d16` | Primary headings, active navigation labels, key metrics. |
| `--secondary` | `#f8fafc` | Recessed card headers, sidebar shells (`ConsoleShell`), subtle panels. |
| `--muted` | `#f1f5f9` | Secondary button hover fills, subtle inactive chips, progress track base. |
| `--muted-foreground` | `#525d73` | Supporting descriptions, captions, inactive nav labels (WCAG AA compliant on `#ffffff` and `#f8fafc`). |
| `--border` | `#e2e8f0` | Structural hairline dividers, card borders, input borders. |
| `--input` | `#cbd5e1` | Explicit form borders where higher edge contrast is required. |

### Brand & Focus Tokens
| Token | Hex / Value | Semantic Role |
|---|---|---|
| `--primary` | `#090d16` | Default primary button fill (Obsidian Ink) with `#ffffff` text. |
| `--brand-accent` | `#4f46e5` | Signal Indigo for `accent` CTA buttons, active underlines, eyebrow markers, links, and focus rings. |
| `--brand-accent-hover` | `#4338ca` | Hover fill for `accent` buttons. |
| `--ring` | `#4f46e5` | Accessible keyboard `:focus-visible` outlines and active input focus rings. |

### Obsidian Code & Telemetry Tokens
| Token | Hex / Value | Semantic Role |
|---|---|---|
| `--obsidian` | `#090d16` | Brand mark emblem background, inverse primary surfaces. |
| `--obsidian-code` | `#060913` | Terminal / code snippet block backgrounds (`SdkQuickstart`, `ApiPage`, `DocsPage`, `McpSection`). |
| `--obsidian-header` | `#0b101e` | Terminal chrome tab/header bar. |
| `--obsidian-border` | `#1b2438` | Terminal frame border and internal tab bar dividers. |

### Retrieval Layer & Semantic Accents (Restrained)
| Token | Hex / Value | Semantic Role |
|---|---|---|
| `--tier-ghost` / `--success` | `#059669` | GHOST cache tier indicators, verified states, positive status icons. |
| `--tier-lite` | `#4f46e5` | LITE HTTP / Feed tier highlights. |
| `--tier-edge` | `#334155` | EDGE Readability extraction tier accent. |
| `--tier-live` | `#090d16` | LIVE headless Chromium execution tier accent. |
| `--warning` | `#d97706` | Unverified-email banners, latency/retry notices (`amber-50` container with `amber-950` text). |
| `--destructive` | `#dc2626` | Validation errors, error alerts (`red-50` container with `red-800/900` text). |

---

## 3. Typography

Fonts are loaded in `index.html` and mapped in `@theme inline` (`src/index.css`):

| Role | Font Stack | Characteristics & Usage |
|---|---|---|
| **Display & Headings** (`--font-display`, `--font-heading`) | `"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif` | Tight tracking (`-0.025em` to `-0.035em`), `[text-wrap:balance]`. Used for `h1`–`h6`, KPI values, and wordmark. |
| **Body & UI Prose** (`--font-sans`) | `"DM Sans", ui-sans-serif, system-ui, sans-serif` | Clean geometric readability with `antialiased` smoothing and `text-pretty` on long descriptions. |
| **Technical & Telemetry** (`--font-mono`) | `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace` | Uppercase `11px` eyebrows (`tracking-[0.16em]`), endpoint paths, latency badges, tier codes, table headers, and code blocks. Always pair numeric telemetry with `tabular-nums`. |

### Type Scale Guidelines
- **Landing Hero `<h1>`**: `clamp(2.55rem, 5.4vw, 4.75rem)`, `leading-[1.03]`, `font-bold`.
- **Dedicated Page `<h1>`**: `text-3xl sm:text-5xl lg:text-6xl`, `font-bold`.
- **Section `<h2>`**: `text-3xl sm:text-[2.65rem] sm:leading-[1.08]`, `font-semibold`.
- **Card / Subsection `<h3>`**: `text-lg` to `text-2xl`, `font-semibold`.
- **Eyebrows**: `font-mono text-[11px] font-semibold uppercase tracking-[0.16em]` prefixed by a `20px × 1px` horizontal rule (`Eyebrow` component).

---

## 4. Layout & Spacing

- **Page Container (`container-page`)**: Centered `max-width: 78rem` (`1248px`) with `1.25rem` (`20px`) horizontal padding on mobile and `2rem` (`32px`) at `>= 40rem`.
- **Marketing Section Rhythm**: Alternating crisp `border-t` / `border-b` `border-border` full-bleed dividers with generous vertical breathing room (`py-20 sm:py-28`).
- **Grid Cell Composition**: Multi-item metrics (`PlatformPathways`, `testimonials` stats strip, `PricingPage` overage limits, `McpSection` architecture pipeline) use flat `divide-y divide-border sm:divide-x` inside a single `rounded-xl border border-border bg-white shadow-subtle` container rather than disconnected floating cards.
- **Sticky Navigation**: Marketing `SiteHeader` (`h-16`, `sticky top-0 z-40`), Dashboard `ConsoleShell` sidebar (`lg:w-64`, `bg-[#F8FAFC]`) + compact sticky top bar (`h-14`).

---

## 5. Elevation & Depth

OriginZero uses restrained, crisp light-mode shadows defined in `src/index.css`:

- `--shadow-subtle`: `0 1px 2px 0 rgb(9 13 22 / 0.04)` — Default surface panels, architectural containers, default buttons.
- `--shadow-soft`: `0 2px 6px -1px rgb(9 13 22 / 0.05), 0 1px 2px -1px rgb(9 13 22 / 0.03)` — Compact raised elements.
- `--shadow-card`: `0 4px 12px -2px rgb(9 13 22 / 0.05), 0 1px 3px 0 rgb(9 13 22 / 0.03)` — Card hover elevation, auth card, CTA form panel.
- `--shadow-float`: `0 16px 36px -12px rgb(9 13 22 / 0.14), 0 4px 12px -4px rgb(9 13 22 / 0.06)` — Hero infrastructure pipeline preview frame, mobile drawer.
- `--shadow-obsidian`: `0 18px 40px -15px rgb(9 13 22 / 0.28), 0 0 0 1px rgb(9 13 22 / 0.08)` — Dark code/terminal containers.

---

## 6. Shapes & Surface Textures

- **Base Radius**: `--radius: 0.625rem` (`10px`). Buttons use `rounded-lg`, primary cards and dark code frames use `rounded-xl`, feature hero containers use `rounded-2xl`.
- **Architectural Grids**:
  - `bg-grid-architecture`: Subtle `36px` coordinate grid (`rgb(9 13 22 / 0.03)`) over `#ffffff` canvas.
  - `bg-grid-obsidian`: `40px` subtle grid over `#090d16` when dark-framed panels are explicitly needed.
- **No Generic Pill Overload**: Avoid rounding standard cards, status panels, or metrics into soft pill capsules; prefer squared-off `rounded-md` / `rounded-lg` corners with crisp `1px` borders.

---

## 7. Motion & Micro-interaction

- **Timing & Easing**: Short, crisp transitions (`150ms`–`200ms`) using `cubic-bezier(0.16, 1, 0.3, 1)` for interactive hover lifts (`card-interactive` lifts `-2px`) and `details::details-content` CSS accordion sizing (`interpolate-size: allow-keywords`).
- **Scroll Reveals (`Reveal`)**: Subtle `14px` upward reveal via `motion/react` (`once: true`) that automatically respects `useReducedMotion()`.
- **Reduced Motion Compliance**: `@media (prefers-reduced-motion: reduce)` disables smooth scroll, hover transforms, and accordion/card transitions globally in `src/index.css`.

---

## 8. Voice & Content Strategy

- **Domain Precision**: Speak directly to infrastructure, AI agent orchestration, latency, cost avoidance, and security guarantees (`GHOST`, `LITE`, `EDGE`, `LIVE`, `SIR`, `MCP`).
- **Metric-Backed & Concise**: Pair architectural claims with exact units (`1 ms`, `85.0%`, `98.4%`, `$0.0001 / req`) rather than vague marketing adjectives.
- **Strict Content Boundaries**: Dedicated pages (`/api`, `/mcp`, `/pricing`, `/docs`) hold deep reference material; the homepage (`/`) remains a clean architectural introduction linking out to those pages.

---

## 9. Components

Core primitives in `src/components/`:

- **`Button` / `buttonVariants` (`src/components/ui/button.tsx`)**:
  - Variants: `default` (`bg-primary`), `accent` (`bg-brand-accent`), `inverse`, `outline`, `outlineDark`, `secondary`, `ghost`, `link`.
  - Sizes: `sm` (`h-8`), `default` (`h-9`), `lg` (`h-10`), `xl` (`h-11`), `icon` (`size-9`).
  - States: Explicit `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`, subtle `active:scale-[0.985]`, clear `disabled:opacity-50`.
- **`Logo` (`src/components/shared/logo.tsx`)**: Coordinate crosshair + outer origin aperture + `#6366F1` core dot emblem (`32×32`) paired with `Origin` + `Zero` (`text-brand-accent`) wordmark.
- **`SectionHeading` & `Eyebrow` (`src/components/shared/section-heading.tsx`)**: Standardized section headers with mono hairline-prefixed eyebrow.
- **`SdkQuickstart` / Code Frames (`src/components/SdkQuickstart.tsx`, `src/components/sections/mcp-section.tsx`)**: Dark `#060913` code frames with `role="tablist"` switchers, `#0B101E` header bars, and live clipboard copy confirmation.
- **`ConsoleShell` (`src/components/dashboard/ConsoleShell.tsx`)**: Fixed `256px` `#F8FAFC` desktop sidebar + mobile `dialog` drawer, workspace scope switcher, email verification banner, and lazy-loaded workspace views.
- **Future Research / Intelligence Modules**: Must mount cleanly inside `ConsoleShell` (white/slate cards with `#e2e8f0` hairline dividers, mono trace metadata, `#060913` payload inspectors if raw outputs are shown, and `tabular-nums` latency/cost telemetry).

---

## 10. Accessibility & Modern Web Standards

Aligned with `GoogleChrome/modern-web-guidance` and `ChromeDevTools` accessibility checks:

1. **Keyboard Navigation & Landmarks**: Every view provides a visually-hidden `Skip to main content` link (`#main-content`), one `<main id="main-content" tabIndex={-1}>`, semantic `<header>`, `<nav aria-label="...">`, and `<footer>` landmarks, and clean `aria-current="page"` state on active links.
2. **Focus Visibility**: Global `:focus-visible` outlines (`2px solid var(--ring)`, `outline-offset: 2px`) ensure every link, button, tab, summary, and form control shows an unambiguous focus indicator without cluttering mouse clicks.
3. **Strict Heading Hierarchy**: Maintain unbroken `<h1>` -> `<h2>` -> `<h3>` ordering on every page—never jump heading levels for visual sizing alone.
4. **Dialogs, Drawers & Tabs**: Mobile navigation menus and console drawers implement `role="dialog"`, `aria-modal="true"`, `Escape` key dismissal, and adequate mobile touch targets (`min-h-[44px]`). Tabbed switchers use `role="tablist"` / `role="tab"` / `aria-selected`.
5. **Contrast & Native Web APIs**: Body and muted slate text (`#525d73` on `#ffffff` / `#f8fafc`, `slate-200` on `#060913`) preserve accessible contrast ratios; accordions use native `<details>` + CSS `details::details-content` transitions rather than heavy JS collapse state.

---

## 11. Do's and Don'ts

- **DO** keep page backgrounds pure white (`#ffffff`) and recessed cards subtle slate (`#f8fafc`).
- **DO** use `#060913` / `#090d16` dark frames strictly for terminal/code payloads, badges, and primary ink buttons.
- **DO** enforce `font-mono tabular-nums` on every latency, status code, credit count, or benchmark value.
- **DON'T** introduce rainbow gradients, neon dark-mode page washes, or excessive rounded pill badges across cards.
- **DON'T** alter existing OriginZero navigation labels, routes, terminology (`GHOST`, `LITE`, `EDGE`, `LIVE`, `SIR`), or duplicate dedicated `/pricing`, `/api`, `/mcp`, `/docs` content onto the homepage.
- **DON'T** wrap clickable divs around actions—use native `<a>` or `<button type="button">` with proper labels and keyboard support.
