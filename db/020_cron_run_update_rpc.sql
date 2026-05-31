-- DrinkBring Control: missing UPDATE companion for cron_run_log (db/019).
--
-- /api/cron/sync-all writes a "started" row up front via cron_run_log, then
-- updates that row with the real per-stage summary as work finishes — by
-- calling cron_run_update(...). That function was never defined, so every
-- cron_runs row stayed stuck at {ok:false, duration_ms:0, status:"started"}
-- (the sync work itself ran fine; only the audit row was wrong). This adds it.
--
-- Same SECURITY DEFINER + pinned search_path + revoke/grant pattern as 019.

create or replace function public.cron_run_update(
  p_id          bigint,
  p_finished_at timestamptz,
  p_duration_ms integer,
  p_ok          boolean,
  p_summary     jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.cron_runs
     set finished_at = p_finished_at,
         duration_ms = p_duration_ms,
         ok          = p_ok,
         summary     = p_summary
   where id = p_id;
end;
$$;

revoke all on function public.cron_run_update(bigint, timestamptz, integer, boolean, jsonb)
  from public;
grant execute on function public.cron_run_update(bigint, timestamptz, integer, boolean, jsonb)
  to anon, authenticated;
