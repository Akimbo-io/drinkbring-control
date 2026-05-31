-- DrinkBring Control: AI Content Studio jobs
-- One row per video generation kicked off by /api/studio/generate.
-- The actual mp4/poster live in object storage / public/studio/jobs/ — this
-- table tracks the job, its product, status, and (when done) the published URL.

do $$ begin
  create type public.studio_job_status as enum (
    'queued', 'running', 'ready', 'failed', 'cancelled'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.studio_jobs (
  id              text         primary key,                 -- slug + uuid8 (matches path)
  product_id      bigint       references public.products (id) on delete set null,
  product_name    text,                                     -- snapshot, in case product is deleted
  status          public.studio_job_status  not null default 'queued',
  beats           integer      not null default 6,
  video_url       text,                                     -- public path / object-storage url
  poster_url      text,
  duration_sec    numeric(8, 2),
  storyboard      jsonb,                                    -- the LLM-written script
  error_message   text,
  created_by      uuid         references auth.users (id) on delete set null,
  created_at      timestamptz  not null default now(),
  updated_at      timestamptz  not null default now(),
  finished_at     timestamptz
);

create index if not exists studio_jobs_product_idx    on public.studio_jobs (product_id);
create index if not exists studio_jobs_status_idx     on public.studio_jobs (status);
create index if not exists studio_jobs_created_idx    on public.studio_jobs (created_at desc);

drop trigger if exists studio_jobs_touch_updated_at on public.studio_jobs;
create trigger studio_jobs_touch_updated_at
before update on public.studio_jobs
for each row execute function public.touch_updated_at();

alter table public.studio_jobs enable row level security;

drop policy if exists studio_jobs_read_all on public.studio_jobs;
create policy studio_jobs_read_all
on public.studio_jobs
for select
to anon, authenticated
using (true);
