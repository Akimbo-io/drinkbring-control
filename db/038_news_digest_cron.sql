-- DrinkBring Control: daily news-digest cron ("Новинарски дайджест по график").
--
-- The schedule was documented in db/024 but never applied live; this records
-- the fire function + schedule the same way db/032 (blog auto-draft) does.
-- A SECURITY DEFINER function net.http_post's the Vercel route with the shared
-- X-Cron-Secret, scheduled at 05:00 UTC. pg_cron runs in UTC, so that is 08:00
-- Sofia in summer (EEST) / 07:00 in winter (EET) — same DST behaviour as the
-- sync (03:00 UTC) and blog (04:00 UTC) jobs.
--
-- PREREQUISITE: the route /api/cron/news-digest must be live on prod (the digest
-- feature merged to main + deployed). Until then this fires but the prod URL
-- 404s — exactly as the blog job did before its deploy.

create or replace function public._news_digest_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/news-digest';
  v_secret text := 'ef8ca8f69f255c94582b015336407ca33e2c921c8acaecf4e956e2ceefde80e3';
begin
  select net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', v_secret
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 300000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

-- Schedule by name (create-or-replace). pg_cron schedules are applied live in
-- the Supabase SQL editor / MCP, NOT replayed as part of a migration:
--
--   select cron.schedule(
--     'drinkbring-news-digest',
--     '0 5 * * *',
--     $job$ select public._news_digest_fire(); $job$
--   );
--
-- Verify:    select jobname, schedule, active from cron.job
--              where jobname = 'drinkbring-news-digest';
-- Last runs: select status, return_message, start_time from cron.job_run_details
--              where jobid = (select jobid from cron.job where jobname='drinkbring-news-digest')
--              order by start_time desc limit 5;
-- Remove:    select cron.unschedule('drinkbring-news-digest');
