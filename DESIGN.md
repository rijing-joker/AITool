---
name: AiTool
description: Local-first AI toolbox with quiet management surfaces.
colors:
  accent-green: "#059669"
  accent-green-deep: "#047857"
  accent-green-light: "#10b981"
  accent-green-night-light: "#34d399"
  accent-blue: "#2563eb"
  accent-blue-deep: "#1d4ed8"
  accent-blue-light: "#3b82f6"
  accent-copper: "#b45309"
  accent-copper-deep: "#92400e"
  accent-copper-light: "#d97706"
  wallpaper-veil-light: "rgb(246 249 246 / 75%)"
  wallpaper-veil-dark: "rgb(5 6 5 / 75%)"
components:
  button-primary-green:
    backgroundColor: "{colors.accent-green-deep}"
    height: "40px"
  button-primary-blue:
    backgroundColor: "{colors.accent-blue-deep}"
    height: "40px"
  button-primary-copper:
    backgroundColor: "{colors.accent-copper-deep}"
    height: "40px"
  wallpaper-veil-light:
    backgroundColor: "{colors.wallpaper-veil-light}"
  wallpaper-veil-dark:
    backgroundColor: "{colors.wallpaper-veil-dark}"
---

# AiTool — Design System

Derived from `dashboard/src/styles.css` + `dashboard/tailwind.config.cjs`. Tailwind utility classes use the `oai-*` token names. The language is TokenTracker's, inherited unchanged by the AiTool merge — the newer AI Proxy, Provider Configs, and CLI Sessions pages are held to the same tokens.

The theme behavior is implemented in `dashboard/src/ui/foundation/ThemeProvider.jsx`; native appearance changes feed the same provider. This document describes shared tokens and conventions; feature behavior is in [docs/architecture.md](docs/architecture.md).

## Color (OKLCH, green-tinted neutrals, hue 145)

- **Neutrals** `oai-gray-50…950`: every neutral is tinted toward green (chroma ~0.005–0.03, hue 145). Surfaces, borders, text. Dark mode overrides the ramp; `ThemeProvider` defaults to `system` and persists an explicit light/dark/system choice.
- **Brand accent**: emerald — `--oai-blue: #059669` (token name is legacy; the brand is green), light `#10b981`, dark `#047857`. Exposed as `oai-brand` utilities. Used for primary action, current selection, cost figure, and "you/me" highlight only. Restrained: accent ≤10% of surface.
- **Semantic**: success `#10b981`, warning `#f59e0b`, error `#ef4444`, info `#059669`.
- Never `#000`/`#fff`: base black `#0a0a0a`, white `#fafafa`.
- Per-provider category colors come from `getProviderColor()` (data-viz only, in distribution bars/charts).

Hex fallbacks in `styles.css` support older WebViews; its `@supports` block restores OKLCH on compatible engines.

## Colors

### Primary — local accent choices

Forest is the default; Blue and Copper are optional browser-local preferences. The frontmatter records the shipped accent values, and `.impeccable/design.json` carries eight sampled stops from each existing ramp. This addition covers the accent choices, not a refresh of the incumbent neutral guidance above.

- **Forest** uses `accent-green`, `accent-green-deep` and `accent-green-light` for the light theme's primary, darker and lighter aliases. In dark mode those aliases use `accent-green-light`, `accent-green` and `accent-green-night-light`; the numbered ramp stays the same.
- **Blue** uses `accent-blue`, `accent-blue-deep` and `accent-blue-light` for the primary, darker and lighter aliases in both themes.
- **Copper** uses `accent-copper`, `accent-copper-deep` and `accent-copper-light` for the primary, darker and lighter aliases in both themes. Its pale stops are amber and its deepest stops are brown, matching the implemented ramp.

**The Brand Roles Rule.** A local accent substitutes the existing brand ramp on shared primary actions, active navigation, brand-colored links and selection text. Primary buttons use ramp stop 700, hover 800 and press 900; brand focus rings use 500. Keep semantic status and provider-chart colors in their existing roles.

The Tailwind `oai-brand` mappings resolve the CSS `--brand-*` variables, selected by `data-aitool-accent` on the document root. Legacy `--oai-blue` mappings, the global focus outline and text caret retain the incumbent green values. Theme selection remains independent of accent selection.

## Typography

- **Sans**: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, …` (system stack). `font-sans` and `font-oai` both resolve `--oai-font-sans`, including explicit local CJK sans fallbacks so Chinese labels do not fall through to a serif face. No font download is required.
- **Mono**: `"SF Mono", SFMono-Regular, ui-monospace, Menlo, …` (`font-mono`) for token counts, terminal-style copy, IDs.
- Numbers use `tabular-nums`.
- Fixed rem-ish scale (Tailwind `text-xs … text-7xl`); product UI uses fixed steps, NOT fluid clamp headings. The one giant metric is the exception and must be width-bounded.

## Layout & components

- Card primitive: `Card` (single border + subtle elevation). No nested cards.
- Shared atoms live in `dashboard/src/ui/components/`. Use `PageHeader` for page titles/descriptions/actions and `PageTabs` for route-local navigation, including CLI Sessions. Keep management pages on a `max-w-6xl` content grid with `px-4 sm:px-6` and `py-6 sm:py-8` spacing; the session reader keeps its full-height layout.
- Surfaces: the app canvas uses `oai-gray-50` / dark `oai-gray-950`; cards and controls use `oai-white` / dark `oai-gray-900`. Section headings use sentence case, `text-sm font-semibold`; secondary copy uses `oai-gray-600` / dark `oai-gray-400`.
- Actions: `Button` primary uses `oai-brand-700` with light text; secondary and ghost are neutral, danger uses the red semantic palette. Use `size="icon"` for square 40px icon controls. Inputs and selects share 40px height and 8px corners. Active page tabs and sidebar items carry the brand accent.
- Keyboard focus must remain visible. The global inset outline survives clipped/scrolling containers; never suppress outlines or Tailwind rings globally. Select menus render above management dialogs and expose a highlighted keyboard state.
- Responsive shell: desktop sidebar `hidden lg:flex`; mobile drawer + `MobileTopBar` (hamburger) `lg:hidden`. Content scrolls inside `div.flex-1.overflow-y-auto`.
- Breakpoints: Tailwind defaults (`sm`=640, `md`=768, `lg`=1024). Phone target 360–430px.
- Motion: `motion/react`, ease-out, 150–250ms, state-conveying only. Respect `prefers-reduced-motion`.

## Elevation & Depth

### Optional wallpaper

Wallpaper is a user-selected browser asset behind the outer app shell. It is centered, covers the available shell, and does not repeat. A full-shell, non-interactive veil uses `wallpaper-veil-light` in light mode and `wallpaper-veil-dark` in dark mode; direct shell children sit above it. The implementation keeps the main reading surface and controls opaque, preserving the existing borders and elevation.

**The Reading Surface Rule.** Wallpaper remains behind the shell; keep task content on its existing readable background.

No shipping raster belongs to this addition. The wallpaper is runtime browser data; acceptance screenshots are evidence, not design assets or default wallpaper choices.

## Components

### Local appearance controls

The accent picker uses the shared Select with localized Forest, Blue and Copper options. Wallpaper selection and removal use shared secondary Buttons in the existing settings row, with controls wrapping on narrow screens. The picker accepts local PNG, JPEG, WebP or AVIF files below 8 MiB. Saved wallpaper is resized to fit within 2560 pixels in either dimension and stored as JPEG in browser IndexedDB; accent preference is stored in localStorage.

Publish a changed appearance after its storage operation succeeds. A failed save keeps the previous preference or wallpaper and displays a localized inline alert; selection and removal remain deliberate user actions. Keep these controls within the existing appearance section rather than introducing another visual system.

## Mobile structural rules (this project)

- Tab/segment groups: single horizontal-scroll row, never `flex-wrap` into stacks.
- Big metric: cap with `clamp()`/responsive font so it never clips at 360px.
- Data tables: collapse secondary columns below `sm`; keep the key metric on-screen (no horizontal scroll for core data). Detail goes to the profile/expand view.
- Touch targets ≥40px; tap feedback via `active:` states.

## CLI Sessions — CC Switch parity

The `/cli-sessions` surface follows cc-switch bd487e8 within the existing AiTool shell. Its scoped `cli-sessions.css` uses neutral reading backgrounds, orange primary actions and provider-specific reader accents. It replaces the shared PageHeader/PageTabs/max-width management layout on this route only: 56px session rows, a compact source/search/grouping control row, 820px reading rows and a 260px desktop outline. Phone reading starts with the outline closed and keeps coarse-pointer actions at least 40px. Session menus, image previews and operation dialogs carry the same local tokens through portals. Other pages retain the shared tokens above.
