-- DrinkBring Control: durable storage for studio videos + zombie-job sweep.
--
-- Problem 1: generated videos lived ONLY in /public/studio/jobs (gitignored,
-- ephemeral on Vercel, lost on re-clone). The generate route now uploads
-- final.mp4 + poster.jpg to this public bucket and persists the storage URLs.
--
-- Problem 2: if the dev server dies mid-generation (restart, taskkill), the
-- job row stays status='running' forever — "Моите видеа" shows an eternal
-- "Генерира" card with nothing to open. The sweep RPC fails out anything
-- running implausibly long; getStudioJobs calls it before reading.

insert into storage.buckets (id, name, public)
values ('studio', 'studio', true)
on conflict (id) do nothing;

create or replace function public.studio_jobs_sweep_stale()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.studio_jobs
  set status        = 'failed',
      error_message = 'прекъснато — генерирането не завърши (сървърът е спрян по време на работа)',
      finished_at   = now()
  where status in ('queued', 'running')
    and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.studio_jobs_sweep_stale() from public;
grant execute on function public.studio_jobs_sweep_stale() to anon, authenticated;
