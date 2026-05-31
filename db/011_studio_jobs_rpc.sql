-- DrinkBring Control: studio_jobs lifecycle RPCs.
--
-- /api/studio/generate runs in a browser-anon context (no service role on the
-- server). Rather than weaken the studio_jobs RLS to "anon can write any row",
-- we expose two narrow SECURITY DEFINER functions: one to register a job at
-- start, one to mark it done/failed at end. Anon can only do those two things
-- with the shape we control, not arbitrary writes.

create or replace function public.studio_jobs_start(
  p_id           text,
  p_product_url  text,
  p_product_name text,
  p_beats        int
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id bigint;
begin
  if p_product_url is not null and p_product_url <> '' then
    select id into v_product_id from public.products where url = p_product_url;
  end if;
  insert into public.studio_jobs (id, product_id, product_name, status, beats)
  values (p_id, v_product_id, p_product_name, 'running', p_beats)
  on conflict (id) do update
    set status = excluded.status,
        beats  = excluded.beats,
        product_id   = coalesce(public.studio_jobs.product_id, excluded.product_id),
        product_name = excluded.product_name,
        updated_at   = now();
end;
$$;

create or replace function public.studio_jobs_finish(
  p_id            text,
  p_status        public.studio_job_status,
  p_video_url     text,
  p_poster_url    text,
  p_duration_sec  numeric,
  p_error_message text,
  p_storyboard    jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.studio_jobs
  set status        = p_status,
      video_url     = p_video_url,
      poster_url    = p_poster_url,
      duration_sec  = p_duration_sec,
      error_message = p_error_message,
      storyboard    = coalesce(p_storyboard, storyboard),
      finished_at   = now()
  where id = p_id;
end;
$$;

-- Lock down + expose to anon. revoke from public to keep search_path-attacks
-- from picking up a SECURITY DEFINER call from a random schema.
revoke all on function public.studio_jobs_start(text, text, text, int) from public;
revoke all on function public.studio_jobs_finish(
  text, public.studio_job_status, text, text, numeric, text, jsonb
) from public;

grant execute on function public.studio_jobs_start(text, text, text, int)
  to anon, authenticated;
grant execute on function public.studio_jobs_finish(
  text, public.studio_job_status, text, text, numeric, text, jsonb
) to anon, authenticated;
