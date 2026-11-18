-- DrinkBring Control: social publish-state sync ("Публикувани" се пълни само).
--
-- Posts handed to Buffer stayed "scheduled" forever because nothing read the
-- result back. This fires /api/cron/social-sync every 30 minutes, the same way
-- db/038 fires the news digest. The route asks Buffer for each open hand-off
-- and moves the row to published (with Buffer's sentAt) or failed.
--
-- The shared secret is NOT stored in this file (db/038 did, and that key is
-- now in git history): paste the value of the Vercel env CRON_SECRET into the
-- SQL editor when applying, in place of <CRON_SECRET>.

create or replace function public._social_sync_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/social-sync';
  v_secret text := '<CRON_SECRET>';
begin
  select net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', v_secret
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

-- Schedule by name (create-or-replace), applied live in the Supabase SQL editor:
--
--   select cron.schedule(
--     'drinkbring-social-sync',
--     '*/30 * * * *',
--     $job$ select public._social_sync_fire(); $job$
--   );
--
-- Verify:    select jobname, schedule, active from cron.job
--              where jobname = 'drinkbring-social-sync';
-- Last runs: select status, return_message, start_time from cron.job_run_details
--              where jobid = (select jobid from cron.job where jobname='drinkbring-social-sync')
--              order by start_time desc limit 5;
