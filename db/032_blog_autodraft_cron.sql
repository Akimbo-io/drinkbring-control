-- DrinkBring Control: daily blog auto-draft (Agent 03 "нова статия всеки ден").
--
-- Third daily pg_cron job. Mirrors _daily_cron_fire (03:00 UTC sync) and
-- _news_digest_fire (05:00 UTC digest): a SECURITY DEFINER function does a
-- net.http_post to the Vercel route with the shared X-Cron-Secret, scheduled
-- at 04:00 UTC (07:00 Sofia) — between the two so a slow Claude article never
-- starves either of its time budget, and the draft is ready by the morning.
--
-- The route is a NO-OP until BLOG_AUTODRAFT_ENABLED=true on Vercel (default
-- off, so the daily Claude spend is opt-in). It also 404s until the next prod
-- deploy ships the route — same as the digest job did; it starts working
-- automatically once both conditions are met.

create or replace function public._blog_autodraft_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/blog-autodraft';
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

-- Schedule by name (create-or-replace). Recorded here for reference; applied
-- live via MCP alongside this migration:
--   select cron.schedule(
--     'drinkbring-blog-autodraft',
--     '0 4 * * *',
--     $job$ select public._blog_autodraft_fire(); $job$
--   );
