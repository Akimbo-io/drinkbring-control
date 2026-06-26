# Live/Test mode toggle — design

Date: 2026-06-26
Status: approved (verbal), implementing

## Problem

The dashboard's "test mode" is not one switch. Three independent env vars each
gate a different way the dashboard can write to the real shop:

| Env var | Gates | Risk |
|---|---|---|
| `BLOG_PUBLISH_ENABLED` | blog articles posting to drinkbring.com | low |
| `SOCIAL_PUBLISH_ENABLED` | social posts via Buffer | low/med |
| `CLOUDCART_PUSH_ENABLED` | product price/data writes to the live shop | high |

They live in Vercel env, so changing one needs a redeploy. There is no in-app
control. A user tried to publish a blog post and got the "test mode" (dry-run)
response with no way to flip it. (`BLOG_AUTODRAFT_ENABLED` is a spend gate, not
a live-write gate, and is out of scope.)

## Decision

One master switch (user's explicit choice over per-surface toggles). A single
`app_settings` row `live_mode = {enabled: bool}` decides test vs live for all
three surfaces at once. This reuses the existing `app_settings` pattern (db/040)
that already powers the autonomous-blog toggle: UI-toggleable, cron-readable, no
redeploy.

- `enabled: false` → test (everything simulates). **Default / seed value.**
- `enabled: true`  → live (blog, social, price pushes write for real).

## Mechanism

`src/lib/app-settings.ts` gains:

```ts
isLiveMode(): Promise<boolean>   // true iff live_mode.enabled === true
setLiveMode(enabled, updatedBy): Promise<{ok, error?}>
```

Safety semantics of `isLiveMode()` — the safe state is the fallback:
- missing row / unconfigured admin client → `false` (test)
- env break-glass `LIVE_MODE_LOCKED=true` → forces `false` regardless of the DB
  toggle (a dev kill-switch that can only ever restrict, never enable)

The 9 read sites swap `process.env.X === "true"` → `await isLiveMode()`:

Write gates (6): `lib/blog-publish.ts`, `api/social/publish/route.ts`,
`api/cloudcart/price/commit`, `.../price/revert`, `.../push/commit`,
`.../push/revert`.

Display/state (3): `(dashboard)/blog/page.tsx`, `(dashboard)/social/page.tsx`,
`api/blog/autonomous/route.ts` (its `state()` becomes async).

## Toggle UI

`src/app/api/settings/live-mode/route.ts`:
- `GET` → `{enabled}` for any logged-in user.
- `POST {enabled}` → **owner-only** (`getCurrentProfile` + role/active check, same
  as the autonomous route). Persists via `setLiveMode`, logs a `settings.live_mode`
  activity event.

`src/components/settings/live-mode-card.tsx` (client), wired into the Настройки
page (server fetches `isLiveMode()` for initial state):
- Shows current mode with the shared ModeBadge vocabulary (тренировка / на живо).
- Owner sees the control; workers see read-only state.
- **Going live requires a typed confirmation** (owner types `НА ЖИВО`) because
  price pushes are in scope. Going back to test is one click.
- The confirm copy names exactly what becomes real: blog, social, AND live-shop
  price changes; and warns that if autonomous-blog is on, the daily loop will
  publish for real.

## Safety properties (honoring the standing guardrail)

The guardrail: "don't do anything destructive to the website or actual changes
for the clients, wait for me to do those things manually."

- The switch **writes nothing by itself.** Live mode only means the *next* manual
  action (publish click, price approval) writes instead of simulating. Per-product
  price approval + the stale-diff check remain intact.
- Owner-only; every flip is audit-logged.
- Default OFF; safe state is also the fallback on any misconfig.
- `LIVE_MODE_LOCKED` env break-glass forces test even if the toggle is on.

## Out of scope

- Per-surface toggles (rejected in favor of one switch).
- `BLOG_AUTODRAFT_ENABLED` (spend gate, unrelated).
- Auto-applying anything to the shop.

## Verification

Project bar (no JS test runner): `npx tsc --noEmit` + `eslint` clean. Migration
`db/042_live_mode.sql` is idempotent and seeds OFF, so applying it enables
nothing.
