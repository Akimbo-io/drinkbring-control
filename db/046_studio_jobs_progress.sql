-- DrinkBring Control: live progress for remote-rendered studio videos.
--
-- When the video pipeline runs in the cloud (the Railway render worker, because
-- Python + ffmpeg can't run in a Vercel function), the browser can no longer read
-- the pipeline's NDJSON stream directly. Instead it polls /api/studio/status,
-- which reads this `progress` column. The worker updates it via the
-- studio_jobs_progress RPC below as each stage (script / images / voice /
-- assemble / captions) advances, so the modal shows the same step-by-step
-- feedback it does on localhost.
--
-- Shape (free-form, but this is what the worker writes and the UI reads):
--   { "step": "images", "status": "start"|"done", "done": 3, "total": 8 }

alter table public.studio_jobs
  add column if not exists progress jsonb;

-- Worker-only progress writer. SECURITY DEFINER so it works with the render
-- worker's service-role key without touching RLS. Locked to service_role
-- (mirrors the db/045 system-only model): no dashboard user path exists.
create or replace function public.studio_jobs_progress(
  p_id        text,
  p_progress  jsonb
) returns void
language sql
security definer
set search_path = public
as $$
  update public.studio_jobs
     set progress = p_progress
   where id = p_id;
$$;

revoke execute on function public.studio_jobs_progress(text, jsonb) from public, anon, authenticated;
grant  execute on function public.studio_jobs_progress(text, jsonb) to service_role;
