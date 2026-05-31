-- DrinkBring Control: social posts (the /social screen)
-- Drafts, scheduled posts, and published history across channels.
-- Connects to studio_jobs (the AI Content Studio output) when applicable.

do $$ begin
  create type public.post_channel as enum ('facebook', 'instagram', 'tiktok', 'youtube', 'viber');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.post_status as enum ('draft', 'scheduled', 'published', 'failed');
exception when duplicate_object then null; end $$;

create table if not exists public.social_posts (
  id           bigserial      primary key,
  channel      public.post_channel  not null,
  status       public.post_status   not null default 'draft',
  caption      text,
  asset_url    text,                                  -- image/video URL
  product_id   bigint         references public.products (id) on delete set null,
  studio_job   text,                                  -- studio job id if generated
  scheduled_at timestamptz,
  published_at timestamptz,
  platform_post_id text,                              -- id assigned by FB/IG/TikTok after publish
  created_at   timestamptz   not null default now(),
  updated_at   timestamptz   not null default now()
);

create index if not exists social_posts_channel_idx    on public.social_posts (channel);
create index if not exists social_posts_status_idx     on public.social_posts (status);
create index if not exists social_posts_scheduled_idx  on public.social_posts (scheduled_at);
create index if not exists social_posts_created_idx    on public.social_posts (created_at desc);

drop trigger if exists social_posts_touch_updated_at on public.social_posts;
create trigger social_posts_touch_updated_at
before update on public.social_posts
for each row execute function public.touch_updated_at();

alter table public.social_posts enable row level security;

drop policy if exists social_posts_read_all on public.social_posts;
create policy social_posts_read_all
on public.social_posts
for select
to anon, authenticated
using (true);
