# Background Jobs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every AI/async generation survive navigating away and a page reload, with a single always-visible "running…" indicator.

**Architecture:** Generalize the proven `studio_jobs` pattern into one `background_jobs` table. The screen mints a job id and fires the request without depending on the response, then watches the job row; the route runs the work to completion server-side (Vercel keeps the function alive after the client disconnects) and writes the result to the row. A `useJob` hook polls a single job; a global `<BackgroundTasks/>` tray polls the user's active jobs.

**Tech Stack:** Next.js (App Router, server components + route handlers), Supabase Postgres (SECURITY DEFINER RPCs + RLS), TypeScript, Tailwind. No new third-party services.

## Global Constraints

- **No unit-test runner exists.** Verify each task with: `npx tsc --noEmit`, `npx eslint <changed files>`, `npx next build`, and a runtime/DB check (SQL via Supabase MCP project `aiyosscshyvsozookfeb`, or a throwaway `scripts/_*.mjs` probe). Where behavior is user-visible, do the manual click-off check described in the task.
- **Money:** render prices with `eur()` from `@/lib/format` — never `product.currency` (the DB label is a stale "BGN"; values are EUR).
- **No em dashes** in UI copy or generated text; use commas/parentheses.
- **Bulgarian UI**, informal "ти". Reuse existing tokens (`cream`, `brass`, `ink`, `surface`, `line`, `danger`) and `Icons` from `@/components/ui/icons`.
- **Auth:** route handlers guard with `getAuthUser()` / `unauthorized()` from `@/lib/auth`.
- **Single generation must finish within serverless `maxDuration` (~300s).** A `sweep_stale` RPC flips overrun `running` rows to `failed`.
- **Server runtime:** generation routes use `export const runtime = "nodejs"; export const dynamic = "force-dynamic";`.
- **Reference pattern:** mirror `src/lib/studio.ts` + `db/011_studio_jobs_rpc.sql` + `db/028` (stale sweep) for RPC shape.

---

## Phase 1 — Core job infrastructure

### Task 1: `background_jobs` table + RPCs (DB migration)

**Files:**
- Create: `db/036_background_jobs.sql`

**Interfaces:**
- Produces (DB): table `public.background_jobs`; RPCs `background_jobs_start(p_id, p_kind, p_label, p_payload, p_entity_type, p_entity_id)`, `background_jobs_finish(p_id, p_status, p_result, p_progress, p_error_message)`, `background_jobs_sweep_stale()`.

- [ ] **Step 1: Write the migration**

```sql
-- DrinkBring Control: unified background-job tracker.
-- One row per long-running generation (caption, image, enrich, digest, ...).
-- Mirrors studio_jobs (db/007 + db/011 + db/028): the browser-anon server
-- context registers and finishes its own job via SECURITY DEFINER RPCs.

do $$ begin
  create type public.background_job_status as enum (
    'queued', 'running', 'ready', 'failed', 'cancelled'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.background_jobs (
  id            text        primary key,            -- client-minted (uuid)
  kind          text        not null,               -- 'social.caption' | ...
  status        public.background_job_status not null default 'queued',
  label         text,                               -- human line for the tray
  payload       jsonb,
  result        jsonb,
  entity_type   text,                               -- e.g. 'social_post'
  entity_id     text,
  progress      text,                               -- e.g. '3/10'
  error_message text,
  created_by    uuid        references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  updated_at    timestamptz not null default now()
);

create index if not exists background_jobs_user_status_idx
  on public.background_jobs (created_by, status);
create index if not exists background_jobs_status_idx
  on public.background_jobs (status);
create index if not exists background_jobs_created_idx
  on public.background_jobs (created_at desc);

alter table public.background_jobs enable row level security;

-- A user sees and inserts only their own jobs.
drop policy if exists background_jobs_own_select on public.background_jobs;
create policy background_jobs_own_select on public.background_jobs
  for select using (created_by = auth.uid());

-- start: insert (or re-arm) a running job. SECURITY DEFINER so anon-server can write.
create or replace function public.background_jobs_start(
  p_id text, p_kind text, p_label text,
  p_payload jsonb default null,
  p_entity_type text default null, p_entity_id text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.background_jobs
    (id, kind, label, status, payload, entity_type, entity_id, created_by, started_at)
  values
    (p_id, p_kind, p_label, 'running', p_payload, p_entity_type, p_entity_id, auth.uid(), now())
  on conflict (id) do update set
    status = 'running', label = excluded.label, started_at = now(), updated_at = now();
end $$;

-- finish: terminal status + result/error.
create or replace function public.background_jobs_finish(
  p_id text, p_status public.background_job_status,
  p_result jsonb default null, p_progress text default null,
  p_error_message text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  update public.background_jobs set
    status = p_status,
    result = coalesce(p_result, result),
    progress = coalesce(p_progress, progress),
    error_message = p_error_message,
    finished_at = now(), updated_at = now()
  where id = p_id;
end $$;

-- sweep: any job 'running' longer than 6 min is dead (function was reclaimed).
create or replace function public.background_jobs_sweep_stale()
  returns void language plpgsql security definer set search_path = public as $$
begin
  update public.background_jobs set
    status = 'failed',
    error_message = coalesce(error_message, 'спряно (надвишен лимит)'),
    finished_at = now(), updated_at = now()
  where status = 'running' and started_at < now() - interval '6 minutes';
end $$;

grant select on public.background_jobs to anon, authenticated;
grant execute on function public.background_jobs_start(text, text, text, jsonb, text, text) to anon, authenticated;
grant execute on function public.background_jobs_finish(text, public.background_job_status, jsonb, text, text) to anon, authenticated;
grant execute on function public.background_jobs_sweep_stale() to anon, authenticated;
```

- [ ] **Step 2: Apply to the project** via Supabase MCP `apply_migration` (project `aiyosscshyvsozookfeb`, name `background_jobs`), pasting the file contents.

- [ ] **Step 3: Verify** with `execute_sql`:

Run: `select to_regclass('public.background_jobs') as t, proname from pg_proc where proname like 'background_jobs_%' order by proname;`
Expected: table `background_jobs` exists; rows for `background_jobs_finish`, `background_jobs_start`, `background_jobs_sweep_stale`.

- [ ] **Step 4: Commit**

```bash
git add db/036_background_jobs.sql
git commit -m "feat(jobs): background_jobs table + RPCs"
```

---

### Task 2: `lib/jobs.ts` — server lifecycle wrapper

**Files:**
- Create: `src/lib/jobs.ts`

**Interfaces:**
- Consumes: `getSupabaseServerClient` from `@/lib/supabase/server` (same `client()` guard pattern as `src/lib/studio.ts`).
- Produces:
  - `type JobStatus = "queued" | "running" | "ready" | "failed" | "cancelled"`
  - `type JobKind = "social.caption" | "social.image" | "catalog.enrich" | "catalog.refine" | "digest" | "competitor.refresh"`
  - `type BackgroundJob = { id; kind; status; label; result: unknown; entity_type: string|null; entity_id: string|null; progress: string|null; error_message: string|null; created_at; finished_at: string|null }`
  - `startJob(input: { id; kind; label; payload?; entityType?; entityId? }): Promise<void>`
  - `finishJob(input: { id; status: JobStatus; result?; progress?; errorMessage? }): Promise<void>`
  - `failJob(id: string, message: string): Promise<void>`
  - `getActiveJobs(limit?): Promise<BackgroundJob[]>` (statuses running/queued plus jobs finished in the last 60s, newest first; sweeps stale first)
  - `getJob(id: string): Promise<BackgroundJob | null>`

- [ ] **Step 1: Write the module** (mirror `src/lib/studio.ts` structure: a private `client()` returning `null` when unconfigured; all reads/writes fail-soft).

```ts
/**
 * Background-job lifecycle wrapper — the generalized studio_jobs pattern.
 * Every long-running generation registers a job here, runs server-side to
 * completion, and finishes it; the client watches the row instead of the
 * request, so work survives clicking off and page reloads. See
 * docs/superpowers/specs/2026-06-21-background-jobs-design.md.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type JobStatus = "queued" | "running" | "ready" | "failed" | "cancelled";
export type JobKind =
  | "social.caption" | "social.image" | "catalog.enrich"
  | "catalog.refine" | "digest" | "competitor.refresh";

export type BackgroundJob = {
  id: string;
  kind: JobKind | string;
  status: JobStatus;
  label: string | null;
  result: unknown;
  entity_type: string | null;
  entity_id: string | null;
  progress: string | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
};

const COLS =
  "id, kind, status, label, result, entity_type, entity_id, progress, error_message, created_at, finished_at";

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function startJob(input: {
  id: string; kind: JobKind; label: string;
  payload?: unknown; entityType?: string | null; entityId?: string | null;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  await sb.rpc("background_jobs_start", {
    p_id: input.id, p_kind: input.kind, p_label: input.label,
    p_payload: input.payload ?? null,
    p_entity_type: input.entityType ?? null, p_entity_id: input.entityId ?? null,
  });
}

export async function finishJob(input: {
  id: string; status: JobStatus; result?: unknown;
  progress?: string | null; errorMessage?: string | null;
}): Promise<void> {
  const sb = await client();
  if (!sb) return;
  await sb.rpc("background_jobs_finish", {
    p_id: input.id, p_status: input.status,
    p_result: (input.result ?? null) as never,
    p_progress: input.progress ?? null, p_error_message: input.errorMessage ?? null,
  });
}

export async function failJob(id: string, message: string): Promise<void> {
  return finishJob({ id, status: "failed", errorMessage: message });
}

export async function getJob(id: string): Promise<BackgroundJob | null> {
  const sb = await client();
  if (!sb) return null;
  const { data, error } = await sb.from("background_jobs").select(COLS).eq("id", id).maybeSingle();
  if (error) return null;
  return (data ?? null) as BackgroundJob | null;
}

export async function getActiveJobs(limit = 20): Promise<BackgroundJob[]> {
  const sb = await client();
  if (!sb) return [];
  await sb.rpc("background_jobs_sweep_stale").then(() => {}, () => {});
  // running/queued, OR finished within the last 60s (so the tray can show ✅/❌
  // briefly before it clears). RLS already scopes to the current user.
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const { data, error } = await sb
    .from("background_jobs")
    .select(COLS)
    .or(`status.in.(running,queued),finished_at.gte.${cutoff}`)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as BackgroundJob[];
}
```

- [ ] **Step 2: Verify** `npx tsc --noEmit` (clean) and `npx eslint src/lib/jobs.ts` (clean).

- [ ] **Step 3: Commit** `git add src/lib/jobs.ts && git commit -m "feat(jobs): server lifecycle wrapper"`

---

### Task 3: Job API routes

**Files:**
- Create: `src/app/api/jobs/route.ts` (GET active jobs)
- Create: `src/app/api/jobs/[id]/route.ts` (GET one job)
- Create: `src/app/api/jobs/[id]/cancel/route.ts` (POST cancel)

**Interfaces:**
- Consumes: `getActiveJobs`, `getJob`, `finishJob` from `@/lib/jobs`; `getAuthUser`, `unauthorized` from `@/lib/auth`.
- Produces (HTTP): `GET /api/jobs` → `{ jobs: BackgroundJob[] }`; `GET /api/jobs/:id` → `{ job: BackgroundJob | null }`; `POST /api/jobs/:id/cancel` → `{ ok: true }`.

- [ ] **Step 1: Write `src/app/api/jobs/route.ts`**

```ts
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getActiveJobs } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  return NextResponse.json({ jobs: await getActiveJobs() });
}
```

- [ ] **Step 2: Write `src/app/api/jobs/[id]/route.ts`** (note: App Router params are async in this Next version — see `node_modules/next/dist/docs/` if `params` typing complains; pattern matches existing `[id]` routes like `src/app/api/blog/[id]/route.ts`)

```ts
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  return NextResponse.json({ job: await getJob(id) });
}
```

- [ ] **Step 3: Write `src/app/api/jobs/[id]/cancel/route.ts`**

```ts
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { finishJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getAuthUser())) return unauthorized();
  const { id } = await ctx.params;
  await finishJob({ id, status: "cancelled" });
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 4: Verify** `npx tsc --noEmit`; confirm the `[id]` params signature matches a sibling route (`src/app/api/blog/[id]/route.ts`). Fix to match if the codebase uses a sync `params` shape.

- [ ] **Step 5: Commit** `git add src/app/api/jobs && git commit -m "feat(jobs): job status + cancel API"`

---

### Task 4: `useJob` + `useActiveJobs` client hooks

**Files:**
- Create: `src/hooks/use-job.ts`

**Interfaces:**
- Produces:
  - `useJob(id: string | null): { status: JobStatus | null; progress: string|null; result: unknown; error: string|null }` — polls `GET /api/jobs/:id` every 2s; stops on terminal status (`ready|failed|cancelled`) or when `id` is null.
  - `useActiveJobs(): { jobs: BackgroundJob[]; refresh: () => void }` — polls `GET /api/jobs` every 3s.
- Lint note: clear intervals in the effect cleanup; do not call `setState` synchronously in the effect body (poll inside the interval/async callback) — this codebase enforces `react-hooks/set-state-in-effect` and `react-hooks/purity` (no `Date.now()` in render).

- [ ] **Step 1: Write the hooks** (poll with `setInterval` inside the effect; guard with a `cancelled` flag; terminal status clears the interval).

```ts
"use client";
import * as React from "react";
import type { BackgroundJob, JobStatus } from "@/lib/jobs";

const TERMINAL = new Set<JobStatus>(["ready", "failed", "cancelled"]);

export function useJob(id: string | null) {
  const [job, setJob] = React.useState<BackgroundJob | null>(null);
  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${id}`);
        const data = (await res.json()) as { job: BackgroundJob | null };
        if (cancelled) return;
        setJob(data.job);
        if (data.job && TERMINAL.has(data.job.status) && timer) clearInterval(timer);
      } catch { /* keep polling */ }
    };
    void tick();
    timer = setInterval(tick, 2000);
    return () => { cancelled = true; if (timer) clearInterval(timer); };
  }, [id]);
  return {
    status: job?.status ?? null,
    progress: job?.progress ?? null,
    result: job?.result ?? null,
    error: job?.error_message ?? null,
  };
}

export function useActiveJobs() {
  const [jobs, setJobs] = React.useState<BackgroundJob[]>([]);
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/jobs");
        const data = (await res.json()) as { jobs: BackgroundJob[] };
        if (!cancelled) setJobs(data.jobs ?? []);
      } catch { /* keep polling */ }
    };
    void tick();
    const timer = setInterval(tick, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [nonce]);
  return { jobs, refresh: () => setNonce((n) => n + 1) };
}
```

- [ ] **Step 2: Verify** `npx tsc --noEmit` and `npx eslint src/hooks/use-job.ts` (expect zero `set-state-in-effect`/`purity` errors).

- [ ] **Step 3: Commit** `git add src/hooks/use-job.ts && git commit -m "feat(jobs): useJob + useActiveJobs hooks"`

---

### Task 5: Global `<BackgroundTasks/>` tray + mount in shell

**Files:**
- Create: `src/components/jobs/background-tasks.tsx`
- Modify: the dashboard shell layout — `src/app/(dashboard)/layout.tsx` (mount `<BackgroundTasks/>` once, fixed-position; confirm the file path first with `Glob src/app/(dashboard)/layout.tsx`).

**Interfaces:**
- Consumes: `useActiveJobs` from `@/hooks/use-job`; `Icons` from `@/components/ui/icons` (`loader`, `check`, `x`, `sparkles`).
- Produces: `<BackgroundTasks/>` (no props) — a fixed bottom-right stack of in-flight job chips: spinner + `label`, a ✅ flash on `ready`, a ❌ + `error_message` on `failed`, and a cancel (`x`) button that POSTs `/api/jobs/:id/cancel` then refreshes.

- [ ] **Step 1: Write the component** — render nothing when `jobs` is empty; one chip per job using existing tokens (`bg-ink-2 border-line text-cream`), `whitespace-nowrap`, max width with truncation on `label`.

- [ ] **Step 2: Mount it** in `src/app/(dashboard)/layout.tsx` just inside the root wrapper so it persists across every dashboard route (it must live ABOVE the page so navigation does not unmount it).

- [ ] **Step 3: Verify** `npx next build`; then manual: open `/catalog`, in another action start any existing job-wrapped flow (after Phase 2) and confirm the chip persists while navigating between pages.

- [ ] **Step 4: Commit** `git add src/components/jobs/background-tasks.tsx "src/app/(dashboard)/layout.tsx" && git commit -m "feat(jobs): global background-tasks tray"`

---

## Phase 2 — Product image (the proof flow)

Goal: generate an image on a social post, navigate to the next post, and the
image still finishes and appears; the tray shows it the whole time.

### Task 6: Job-wrap the image route

**Files:**
- Modify: `src/app/api/social/generate-image/route.ts`

**Interfaces:**
- Consumes: `startJob`, `finishJob`, `failJob` from `@/lib/jobs`.
- Request gains an optional client-minted `job_id` (string). Behavior unchanged when omitted (back-compat).

- [ ] **Step 1:** At the top of the handler, after validating `post_id`, read `job_id`. If present: `await startJob({ id: job_id, kind: "social.image", label: "Правя изображение · пост #" + postId, entityType: "social_post", entityId: String(postId) })`.
- [ ] **Step 2:** Wrap the existing `generateImage` + `rehostImage` + `social_posts` update in try/catch. On success, if `job_id`: `await finishJob({ id: job_id, status: "ready", result: { asset_url: assetUrl } })`. On throw, if `job_id`: `await failJob(job_id, (e as Error).message)`, then rethrow/return the existing error response.
- [ ] **Step 3: Verify** `npx tsc --noEmit`; SQL check: trigger once with a `job_id`, confirm a `background_jobs` row goes `running` → `ready` and `social_posts.asset_url` is set.
- [ ] **Step 4: Commit** `git add src/app/api/social/generate-image/route.ts && git commit -m "feat(jobs): wrap product-image generation as a job"`

### Task 7: Client — fire-and-forget + live update via useJob

**Files:**
- Modify: the component with the "Генерирай изображение" button (find via `Grep "generate-image"` in `src/components/social/`, likely `post-card.tsx`).

**Interfaces:**
- Consumes: `useJob` from `@/hooks/use-job`; `crypto.randomUUID()` for the id.

- [ ] **Step 1:** Replace the blocking `await fetch("/api/social/generate-image")` flow with: mint `const jobId = crypto.randomUUID()`, store it in component state (and ideally persist the in-flight job id on the post so a remount re-attaches — store in a small map keyed by post id, or rely solely on the tray), POST `{ post_id, job_id }` without awaiting the result for UI.
- [ ] **Step 2:** `const { status, result } = useJob(activeJobId)`. When `status === "ready"`, read `result.asset_url`, update the displayed image, and `router.refresh()`; clear `activeJobId`. While `status === "running"`, show the inline spinner (the global tray also shows it).
- [ ] **Step 3: Verify (manual click-off):** click generate on post A, immediately scroll/navigate to post B; confirm (a) the tray chip persists, (b) returning to A shows the new image, (c) `background_jobs` row is `ready` and `social_posts.asset_url` set. Then `npx eslint` the file + `npx next build`.
- [ ] **Step 4: Commit** `git add <file> && git commit -m "feat(jobs): product image survives navigation"`

---

## Phase 3 — AI caption

Nuance: the caption result has no persisted home until a draft is saved (it is
generated inside the compose modal). So the **job result carries the caption
text**, and the tray exposes a "Копирай текста" action so the work is recoverable
even if the modal closed.

### Task 8: Job-wrap caption + recover from tray

**Files:**
- Modify: `src/app/api/social/caption/route.ts` (accept `job_id`; `startJob` kind `social.caption`, label e.g. `"Пиша текст · Instagram · <product>"`; on success `finishJob` with `result: { caption }`; on error `failJob`).
- Modify: `src/components/social/video-compose-modal.tsx` (`generateCaption` mints `job_id`, fires without blocking, `useJob` fills the textarea on `ready`).
- Modify: `src/components/jobs/background-tasks.tsx` (when a `social.caption` job is `ready` and its result has `caption`, show a "Копирай текста" button using `navigator.clipboard.writeText`).

- [ ] **Step 1:** Route changes (mirror Task 6). **Step 2:** Modal changes (mirror Task 7, target = textarea). **Step 3:** Tray copy-action for `social.caption`. **Step 4:** Verify tsc/eslint/build + manual: generate caption, close modal mid-run, confirm tray offers the text on completion. **Step 5:** Commit `feat(jobs): caption survives modal close`.

---

## Phase 4 — Catalog enrich + refine

### Task 9: Refine (single text) as a job

**Files:**
- Modify: `src/app/api/catalog/refine/route.ts` (accept `job_id`, kind `catalog.refine`, label `"Подобрявам описание · <name>"`, result `{ description }`).
- Modify: the refine caller in the catalog review modal/sheet (`Grep "/api/catalog/refine"`) to mint id + `useJob`.

- [ ] Steps mirror Task 6/7. Verify + commit `feat(jobs): catalog refine as a job`.

### Task 10: Enrich (batch / all) as a job

**Files:**
- Modify: `src/app/api/catalog/enrich/route.ts` — keep the streaming progress for the open page, but also `startJob`/`finishJob` (kind `catalog.enrich`, `progress` = "<done>/<total>") so the tray reflects a run started from the page.
- Modify: `src/components/catalog/enrich-all-button.tsx` / `enrich-button.tsx` — register the job id so the tray shows progress; the page loop still drives batches when open, but the tray indicates an in-flight enrich.

- [ ] Note in the plan: full server-driven enrich (continuing all batches after click-off) is bounded by `maxDuration`; for now the job mirrors progress and persisted-per-product behavior is unchanged (completed products already persist). Verify + commit `feat(jobs): surface catalog enrich in the tray`.

---

## Phase 5 — Digest + competitor refresh

### Task 11: News digest as a job

**Files:**
- Modify: `src/app/api/digest/generate/route.ts` (accept `job_id`, kind `digest`, result persisted as it already is; `finishJob` on done).
- Modify: `src/components/digest/generate-button.tsx` (mint id, `useJob`, `router.refresh()` on ready).

- [ ] Steps mirror Task 6/7. Verify + commit `feat(jobs): news digest as a job`.

### Task 12: Competitor refresh as a job

**Files:**
- Modify: `src/app/api/competitors/refresh/route.ts` (accept `job_id`, kind `competitor.refresh`, label "Обновявам конкурентни цени").
- Modify: the "Обнови" button caller on `/competitors`.

- [ ] Steps mirror Task 6/7. Verify + commit `feat(jobs): competitor refresh as a job`.

---

## Phase 6 — Surface video in the same tray

### Task 13: Show studio jobs in `<BackgroundTasks/>`

**Files:**
- Modify: `src/app/api/jobs/route.ts` (or `getActiveJobs`) to also include in-flight `studio_jobs` (status `queued`/`running`), normalized into the `BackgroundJob` shape with `kind: "studio.video"` and a label from `product_name`. Do NOT migrate the table; just read both and merge.

- [ ] **Step 1:** Add a `getActiveStudioJobs()` read to `src/lib/studio.ts` (running/queued only) and merge in `getActiveJobs`. **Step 2:** Verify the tray shows a generating video alongside other jobs. **Step 3:** Commit `feat(jobs): show video generations in the tasks tray`.

---

## Self-Review

- **Spec coverage:** table+RPCs (T1), `lib/jobs` (T2), API (T3), `useJob`/tray (T4–T5), product image (T6–T7), caption (T8), enrich/refine (T9–T10), digest/competitor (T11–T12), video-in-tray (T13). Cancellation = T3 + tray. Stale sweep = T1 + `getActiveJobs`. RLS user-scoping = T1. All spec sections map to a task.
- **Type consistency:** `startJob`/`finishJob`/`failJob`/`getActiveJobs`/`getJob` and `BackgroundJob`/`JobStatus`/`JobKind` are defined in T2 and consumed unchanged in T3–T13. RPC arg names (`p_id`,`p_kind`,…) match T1's signatures.
- **Placeholders:** none; per-flow tasks reference the concrete files and the established Task 6/7 shape (same helpers, different route/component), which is the genuine repeated work, not a vague "similar to".
- **Open implementation detail to confirm during T3/T5:** the exact async-`params` signature for `[id]` routes and the exact dashboard layout path — both are verified against existing siblings in their tasks before coding.
