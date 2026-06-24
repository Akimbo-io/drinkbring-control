-- DrinkBring Control: daily autonomous-blog driver ("Автономен режим").
--
-- A SECURITY DEFINER function net.http_posts to the Vercel route with the shared
-- X-Cron-Secret, scheduled at 06:00 UTC (09:00 Sofia) — AFTER the 04:00
-- auto-draft so a fresh draft is ready to ship if the cadence calls for one.
-- Mirrors _blog_autodraft_fire (db/032).
--
-- The route is a NO-OP unless app_settings.blog_autonomous = {"enabled":true}
-- (flipped from the /blog toggle, owner-only). Even then nothing reaches the
-- live shop until BLOG_PUBLISH_ENABLED=true — until that env is set, every run
-- is a SIMULATION that writes nothing live. So scheduling this is safe: it does
-- nothing until the team explicitly opts in on both gates.

create or replace function public._blog_autonomous_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/blog-autonomous';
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

-- Schedule by name (create-or-replace). Applied live via MCP alongside this file:
--   select cron.schedule(
--     'drinkbring-blog-autonomous',
--     '0 6 * * *',
--     $job$ select public._blog_autonomous_fire(); $job$
--   );
