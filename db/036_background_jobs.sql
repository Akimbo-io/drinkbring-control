-- DrinkBring Control: unified background-job tracker.
-- One row per long-running generation (caption, image, enrich, digest, ...).
-- Mirrors studio_jobs (db/007 + db/011 + db/028): the browser-anon server
-- context registers and finishes its own job via SECURITY DEFINER RPCs, so the
-- work survives the client navigating away (truth lives in this row, not the
-- open screen). See docs/superpowers/specs/2026-06-21-background-jobs-design.md.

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

-- A user sees only their own jobs.
drop policy if exists background_jobs_own_select on public.background_jobs;
create policy background_jobs_own_select on public.background_jobs
  for select using (created_by = auth.uid());

-- start: insert (or re-arm) a running job. SECURITY DEFINER so the anon-server
-- context can write its own row; created_by is stamped from auth.uid().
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

-- sweep: any job 'running' longer than 6 min is dead (the function was
-- reclaimed). Flip it to 'failed' so the tray never spins forever.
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
