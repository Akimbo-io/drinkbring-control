# Resilient background generations — unified job system

**Date:** 2026-06-21
**Status:** Approved (design)
**Branch context:** authored on `feat/social-video-posting`

## Problem

AI/async generations in the dashboard lose work when the operator navigates
away ("clicks off"). The operator believes blog generation already survives this
and wants the same everywhere.

**Finding from investigation:** blog generation has no special background
mechanism. It is a blocking request that writes the finished draft to the DB at
the end; on Vercel the function keeps running after the client disconnects, so
the draft appears in the queue later. The only flow with a real, pollable job is
the **video studio** (`studio_jobs`). Every other flow either returns the result
only to the open screen (lost on navigation) or persists but never updates the
UI when you return.

### Current landscape

| Flow | Click-off behaviour | Why |
|---|---|---|
| Video (studio) | ✅ keeps going, saved | `studio_jobs` row + detached process, client polls |
| Blog article | ✅ saved (toast vanishes) | server finishes blocking call, writes DB |
| Blog cover image | ⚠️ saved, no live update | writes DB at end, no poll |
| Product image (KIE) | ⚠️ often lost / not shown | writes DB at end, card unmounts, nothing polls |
| AI caption | ❌ lost | returned to screen only, never persisted |
| Catalog refine ("Подобри с AI") | ❌ lost | returned to editor only |
| Catalog enrich (single/all) | ⚠️ partial | completed items saved, in-flight batch/loop stops |
| News digest (manual) | ❌ lost if unfinished | returned to screen |
| Competitor refresh | ❌ lost if unfinished | blocking, not a job |

## Goal

A single background-job mechanism so **every** generation:

1. survives clicking off **and** a full page reload (truth lives in the DB), and
2. shows a consistent, always-visible "running…" indicator that flips to done.

## Approach (chosen)

Generalize the proven `studio_jobs` pattern into one `background_jobs` table plus
reusable client pieces. **Stay inside Vercel** — no new queue/worker service:
the screen mints a job id and fires the request, then stops depending on the
response and watches the job row instead. The route runs the work start-to-finish
and writes the result to the row; the Vercel function keeps executing after the
client disconnects, exactly like blog/video today.

**Constraint accepted:** a single generation must finish within the serverless
`maxDuration` (~300s). All current generations do (captions seconds, KIE images
bounded to ~240s polling, enrich batches per-10). A durable queue (QStash/Inngest)
for >5-min jobs and deploy-survival is **out of scope** for now, noted as a future
upgrade.

## Architecture

### 1. Data — `background_jobs` table

```
id            text primary key   -- client-minted (uuid), like studio_jobs
kind          text               -- 'social.caption' | 'social.image' |
                                 --   'catalog.enrich' | 'catalog.refine' |
                                 --   'digest' | 'competitor.refresh' | …
status        enum               -- queued | running | ready | failed | cancelled
label         text               -- human line, e.g. "Пиша описание · Beluga 1л"
payload       jsonb              -- input params (optional)
result        jsonb              -- output, or where it landed
entity_type   text               -- optional link target type (e.g. 'social_post')
entity_id     text               -- optional link target id
progress      text               -- optional ("3/10")
error_message text
created_by    uuid references auth.users
created_at / started_at / finished_at / updated_at  timestamptz
```

- Indexes: `(created_by, status)`, `(status)`, `(created_at desc)`.
- RLS: a row is visible/insertable by its `created_by` (the tray shows your own
  jobs). SECURITY DEFINER RPCs `background_jobs_start` / `_finish` / `_sweep_stale`
  mirror the studio RPCs so the browser-anon server context can write safely.
- `background_jobs_sweep_stale`: flips `running` rows older than a threshold to
  `failed` so a killed function never spins forever (copied from studio db/028).

### 2. Server — `src/lib/jobs.ts`

Thin wrapper around the RPCs and reads:
`createJob`, `startJob`, `finishJob`, `failJob`, `getActiveJobs(userScope)`,
`getJob(id)`, `sweepStale()`. One clear purpose: own the job row lifecycle.

Each generation route is refactored to: `startJob(id, kind, label)` → do the work
→ `finishJob(id, { result | entity })` (or `failJob` on error). The route no
longer needs the client to stay connected.

### 3. API

- `GET /api/jobs` → active + recently-finished jobs for the current user (drives the tray).
- `GET /api/jobs/[id]` → one job's status/result (drives `useJob`).
- `POST /api/jobs/[id]/cancel` → mark `cancelled` (best-effort; upstream call not interrupted).

### 4. Client — two reusable pieces

- **`useJob(id)`** hook: polls `/api/jobs/[id]` (~2s) and returns
  `{ status, progress, result, error }`. Stops polling on a terminal status.
- **`<BackgroundTasks/>`** global tray: mounted in the dashboard shell, visible on
  every page. Polls `/api/jobs`, lists in-flight jobs with `Избирам тема…`-style
  running lines, flips to ✅ on completion, toasts when a job finishes, offers
  cancel. This is what makes generations feel alive regardless of navigation.

### Flow (per generation)

```
screen: id = uuid(); fire POST /api/<flow> {id, …}     // do NOT await for result
screen: useJob(id) starts polling                       // + tray shows it
route : startJob(id) → generate → finishJob(id, result) // runs to completion server-side
screen/tray: poll sees 'ready' → update UI / toast
```

## Migration order

1. **Core:** table + RPCs + `lib/jobs.ts` + `/api/jobs*` + `useJob` + `<BackgroundTasks/>` in the shell.
2. **Product image** (top pain): generate on a post, move to the next, image finishes and appears.
3. **AI caption** (currently lost on close).
4. **Catalog enrich / refine**, then **digest**, then **competitor refresh**.
5. **Video:** keep its `studio_jobs` pipeline; surface it in the same tray so all in-flight work is in one place. (Full table merge is optional/future.)

## Cancellation & visibility

- Cancel marks the job `cancelled` and drops it from the tray. Interrupting the
  upstream Claude/KIE call is best-effort (result, if any, is ignored).
- The tray shows the logged-in user's own jobs (scoped by `created_by`).

## Testing / verification

- DB: RPCs create/finish/fail/sweep correctly; RLS scopes by user.
- Per flow: start a generation, navigate away, confirm the job reaches `ready`
  and the result is persisted (DB check) and the UI reflects it on return.
- Stale sweep: a job stuck in `running` past threshold flips to `failed`.
- `tsc` + `eslint` clean; `next build` passes.

## Out of scope (for now)

- Durable queue / external worker (QStash, Inngest, Trigger.dev) for >5-min jobs
  and deploy-survival.
- Cross-user/org-wide job visibility.
- Merging `studio_jobs` into `background_jobs` (kept separate; only surfaced together).
