---
name: modern-web-guidance
description: >-
  Search tool for modern web development best practices (GoogleChrome/modern-web-guidance).
  Execute FIRST for HTML/CSS, PWA, and client-side JS tasks before writing ad-hoc solutions or adding dependencies.
  Trigger for: modals/dialogs/popovers, PWA installability, tables, dark mode, anchor positioning, container queries,
  view transitions, scroll-driven animations, forms, validation, autofill, accessibility, custom selects, scrollbars,
  Core Web Vitals (LCP, INP, CLS), content-visibility, fetch priority, image optimization, security, passkeys,
  HTML sanitization, dates/timezones, and standard HTML/CSS/DOM in Next.js/React.
  Do not trigger for: SQL/ORMs, CI/CD, Docker, Git, or trivial copy/renames.
---

# Modern Web Guidance

Search and retrieve standardized modern web best practices at the **start** of implementing or updating any web UI, PWA behavior, CSS layout/animation, or client-side JS logic before writing ad-hoc solutions or adding third-party dependencies.

## Primary Workflow

### Step 1. Search Use Cases

Run `modern-web-guidance` via `npx` using a **2–5 word action-oriented English query** for a **single web platform capability or UI pattern** (omit framework/library names like React/Tailwind and app-specific nouns):

```sh
npx -y modern-web-guidance@latest search "<query>" --skill-version 2026_11_26-0b45137d
```

- **Match found**: Call `retrieve` directly using the returned guide ID(s).
- **Weak or empty results**: Rephrase once using concrete HTML/CSS/UI primitive nouns (`dialog`, `popover`, `pwa`, `table`, `form`, `scrollbar`).
- **Offline fallback**: If offline or network is blocked, retry with `npx --offline`.

### Step 2. Retrieve Best Practices

```sh
npx -y modern-web-guidance@latest retrieve "<id>"
```

Pass multiple IDs separated by commas to pull both the specific use-case guide and its broader discipline guide (`html`, `css`, `js`, `forms`, `accessibility`, `color`, `performance`, `security`, `pwa`).

### Step 3. Verify & Summarize

Cross-check the implementation against the retrieved guide(s):
- Apply **Baseline Widely Available** features directly; for **Newly Available** or **Limited Availability** features, include lightweight progressive enhancement or fallbacks per the project policy in `AGENTS.md`.
- Adapt vanilla HTML/CSS/JS patterns cleanly to Next.js App Router + React 19 (guard `window`/`HTMLElement` in SSR, use `useId()` for unique SVG/popover/anchor IDs, keep `:root` and `@starting-style` unscoped).

## Alternative Flow: Codebase Modernization Scan

When asked to audit or modernize legacy web patterns across the codebase:

```sh
npx -y modern-web-guidance@latest legacy-scan app --json
```

1. **Scan** `app/` with `legacy-scan --json`.
2. **Verify** every finding against its `keepWhen` / `dropWhen` rubric and discard false positives.
3. **Retrieve** the corresponding guide via `retrieve "<guide-id>"` before refactoring.
4. **Re-scan** modified files and run `npm run typecheck`, `eslint`, and isolated build checks.
