---
name: doodoo-realtime-clock
description: >-
  Doo Doo corporate portal rules for server-synchronized Brasília timestamps (serverClock + /api/time),
  Supabase Realtime Broadcast & Postgres Changes, online/away/DND presence, Windows desktop notifications,
  and Spark-style Buzz alerts. Use when editing chat, presence, notifications, agenda alerts, or timestamps.
---

# Doo Doo Realtime, Presence & Standardized Clock

## 1. Server-Synchronized Brasília Clock (`America/Sao_Paulo`)

- **Never trust raw client `new Date()`** for persisted timestamps (`last_seen`, `created_at`) or presence freshness comparisons — collaborator PCs may have clock skew.
- Use `app/lib/serverClock.ts` (calibrated against `GET /api/time`):
  - `serverNowMs()`, `serverNowDate()`, `serverNowIso()` for current time.
  - `formatPortalTime()`, `formatPortalDate()`, `formatPortalDateTime()`, `portalDayKey()` for display and Today/Yesterday checks in `America/Sao_Paulo`.
- On `doodoo_mensagens` inserts, **omit `created_at`** from the DB payload so PostgreSQL `DEFAULT now()` stamps the canonical database timestamp.
- Before writing initial `last_seen` in presence heartbeats, await `ensureServerClockSynced()`.

## 2. Presence & "Não incomodar" (`ocupado`)

- Presence logic lives in `app/lib/chatPresence.ts` and `app/dashboard/usePortalPresence.tsx` (single writer per mounted portal).
- Active user presence is exposed on `document.documentElement.dataset.userPresence`.
- When `userPresence === 'ocupado'`, **all** sounds (`notificationSound.ts`), Windows pop-ups (`desktopNotifications.ts`), and Buzz overlays (`ChatAttention.tsx`) must remain silenced.
- Explicitly set `status_presenca: 'offline'` on sign-out (`useSignOut.ts` and `layout.tsx`).

## 3. Realtime & Notifications

- Keep Realtime topics unique per mount when listening to `postgres_changes` (prevents React Strict Mode async teardown collisions).
- For instant ephemeral signals (typing indicators, Buzz alerts), use **Supabase Realtime Broadcast** without `private: true` (standard Broadcast works reliably with the project's Realtime config).
- Keep the Windows pop-up allowlist strict in `app/lib/desktopNotifications.ts`: only tasks (assigned / status change), chat messages (normal / urgent / buzz / game), and agenda events.
- Always generate unique notification IDs with `crypto.randomUUID()` (never `Date.now()`) to avoid React duplicate key errors.
