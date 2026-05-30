-- DrinkBring Control: audit table for the daily cron orchestrator.
--
-- One row per fire of /api/cron/sync-all. Includes per-stage breakdown so
-- a "what did the night job do" question is one query, not a Vercel log dive.

create table if not exists public.cron_runs (
  id           bigserial primary key,
  started_at   timestamptz not null,
  finished_at  timestamptz not null,
  duration_ms  integer     not null,
  ok           boolean     not null,
  summary      jsonb       not null,         -- full per-stage breakdown
  created_at   timestamptz not null default now()
);

create index if not exists cron_runs_started_at_idx
  on public.cron_runs (started_at desc);
create index if not exists cron_runs_ok_idx
  on public.cron_runs (ok, started_at desc);

alter table public.cron_runs enable row level security;

drop policy if exists cron_runs_read_all on public.cron_runs;
create policy cron_runs_read_all
  on public.cron_runs
  for select to anon, authenticated
  using (true);

-- SECURITY DEFINER insert: handler runs with anon creds.
create or replace function public.cron_run_log(
  p_started_at  timestamptz,
  p_finished_at timestamptz,
  p_duration_ms integer,
  p_ok          boolean,
  p_summary     jsonb
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into public.cron_runs
    (started_at, finished_at, duration_ms, ok, summary)
  values
    (p_started_at, p_finished_at, p_duration_ms, p_ok, p_summary)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.cron_run_log(timestamptz, timestamptz, integer, boolean, jsonb)
  from public;
grant execute on function public.cron_run_log(timestamptz, timestamptz, integer, boolean, jsonb)
  to anon, authenticated;
