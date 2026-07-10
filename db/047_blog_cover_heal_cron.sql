-- DrinkBring Control: frequent blog cover-repair driver.
--
-- WHY: the twice-weekly auto-draft run (db/043) generates the article and its
-- cover/hero images serially in ONE serverless invocation. Article ~2min + two
-- gpt-image-2 renders ~1.5-2.5min lands right at Vercel's 300s hard cap, so a
-- slow image morning gets the function KILLED mid-cover, leaving a coverless
-- draft (observed 06-23/24/29/30, 07-07, and a full kill 07-10). The in-run
-- self-heal only re-ran on the next Tue/Fri, so a bad Friday draft sat coverless
-- for days.
--
-- FIX: a dedicated route (/api/cron/blog-cover-heal) that repairs at most ONE
-- coverless auto-draft per run, with the whole 300s budget for JUST the images
-- (no article to race). Scheduled every 15 min, so any coverless draft is fixed
-- within minutes. No-op + free when every AI draft already has a cover.
--
-- Mirrors _blog_autonomous_fire (db/041). SECURITY DEFINER + embedded
-- X-Cron-Secret; the PUBLIC/anon/authenticated EXECUTE grant that create implies
-- is a paid-spend hole (see db/044), so we revoke it immediately below.

create or replace function public._blog_cover_heal_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/blog-cover-heal';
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

-- Close the anon-trigger hole (db/044 posture): only pg_cron (owner) may fire it.
revoke execute on function public._blog_cover_heal_fire() from public, anon, authenticated;

-- Schedule every 15 minutes (create-or-replace by name). Applied live via MCP
-- alongside this file, AFTER the route is deployed:
--   select cron.schedule(
--     'drinkbring-blog-cover-heal',
--     '*/15 * * * *',
--     $job$ select public._blog_cover_heal_fire(); $job$
--   );
