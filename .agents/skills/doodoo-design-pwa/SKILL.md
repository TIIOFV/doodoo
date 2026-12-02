---
name: doodoo-design-pwa
description: >-
  Doo Doo portal UI v2, 10-theme CSS token system, native mobile PWA (iOS/Android/Desktop installability,
  manifest, icons, safe-area viewport), and accessible modal/layout conventions.
  Use when creating or updating any UI screen, theme styles, icons, or PWA behavior in doo-doo-app.
---

# Doo Doo Design System v2 & PWA

Follow these conventions for every visual, layout, or PWA change in **Doo Doo**.

## 1. Theme Tokens & Brand Mark

- Never hardcode light-only or dark-only colors for surfaces, borders, or primary buttons. Always use the CSS variables defined in `app/globals.css`:
  `--bg-page`, `--bg-card`, `--bg-input`, `--text-main`, `--text-muted`, `--border-input`, `--surface-hover`, `--btn-primary`, `--tab-active`, `--hero-bg`, `--nav-active-bg`, `--nav-active-shadow`, `--shadow-card`, `--shadow-card-hover`.
- All 10 themes (`light`, `dark`, `ocean`, `nature`, `sunset`, `amethyst`, `aurora`, `solar`, `coral`, `graphite`) are driven by `data-theme` on `<html>` via `ThemeContext`.
- Reuse `BrandBadge`, `LogoDooDoo`, `primaryActionStyle`, `heroSurfaceStyle`, and `heroGridStyle` from `app/components/BrandMark.tsx` (always keep resilient CSS fallbacks).

## 2. Mobile PWA & Safe-Area Rules

- Keep `public/manifest.json` and `public/mainfest.json` **100% identical** (validated by `scripts/phase-3-additional.mjs pwa`).
- Maintain both `"purpose": "any"` icons (`icon-192.png`, `icon-512.png` with transparent rounded corners) and full-bleed opaque `"purpose": "maskable"` icons (`icon-maskable-192.png`, `icon-maskable-512.png`) plus `public/apple-touch-icon.png` (`180x180`, opaque full-bleed for iOS).
- On mobile (`max-width: 1023px`), `.app-shell` in `app/dashboard/portal-mobile.css` must stay anchored via `position: fixed; inset: 0; height: auto` when the software keyboard is closed, and only lock `--app-viewport-height` / `--app-viewport-top` when `data-keyboard-open="true"` (preserves iOS standalone bottom bar flush alignment AND keyboard viewport tests).
- Keep `public/sw.js` strictly scoped to the public offline fallback screen (`/offline.html`, `/icon.svg`, `/offline-retry.js`) and never cache authenticated HTML, RSC payloads, API data, or user uploads (registered in `app/components/PwaProvider.tsx` and validated by `scripts/phase-3-additional.mjs pwa`).
- In `PwaProvider.tsx`, prefer the Web Install API (`navigator.install()`) when supported and fall back cleanly to `beforeinstallprompt`, using `aria-disabled` on install triggers so focus is never dropped.

## 3. Accessibility & Modern Web Primitives

- Pair with the `modern-web-guidance` skill before building modals, popovers, forms, tables, or animations.
- Ensure focus rings (`:focus-visible`), `prefers-reduced-motion`, touch targets (`>= 44px` for controls), and modal scroll locking (`overscroll-behavior: contain` / backdrop scroll lock).
- Render global overlays (`ChatAttention`, toasts, modals) via `createPortal(..., document.body)` so `.app-shell`'s `overflow-hidden` and animations never clip or displace fixed overlays.
