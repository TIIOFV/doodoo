---
name: doodoo-qa-deploy
description: >-
  Doo Doo verification, isolated production build (.next-phase3), Playwright regression testing,
  and safe Git/Vercel deploy procedure. Use before concluding any code change or when deploying to Vercel.
---

# Doo Doo QA, Isolated Build & Deploy

## 1. Static Checks

Always run after editing TypeScript/React files:

```powershell
npm run typecheck
npx eslint <changed-files>
```

## 2. Isolated Production Build (Never Overwrite `.next`)

The developer often runs `next dev` concurrently against `.next`. Always build into the isolated `.next-phase3` directory:

```powershell
node scripts/phase-3-local.mjs build
```

- If a prior sandboxed build failed on Turbopack's CSS worker and left a poisoned `.next-phase3` cache, delete `.next-phase3` before rebuilding:
  `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue .next-phase3`
- Note: On Next.js `16.4.2`, `cacheComponents: true` is enabled. Dynamic Route Handlers (like `app/api/time/route.ts`) must call `await connection()` from `next/server` rather than `export const dynamic = 'force-dynamic'`.

## 3. Regression Suites

Start the isolated mock server (`node scripts/phase-3-local.mjs start` on `127.0.0.1:3300`), run relevant Playwright suites, and stop the server cleanly in the same command:

- PWA manifest, alias & icons: `node scripts/phase-3-additional.mjs pwa`
- Core flows (chat, tasks, notes, agenda, settings, login): `node scripts/phase-3-flows.mjs <area>`
- Mobile viewport & keyboard checks: `node scripts/workspace-refinement-tests.mjs`

## 4. Clean Git / Vercel Deploy

- Only commit when explicitly requested by the user.
- Stage only intentional source/asset changes (`app/`, `public/`, `.agents/`, `AGENTS.md`) — never commit temporary screenshots or scratch audit files in `docs/` unless explicitly requested.
- Pushing to `origin main` triggers automatic Vercel production deployment.
