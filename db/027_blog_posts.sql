-- DrinkBring Control: SEO blog agent (Агент 03 — merged from the Mac-built
-- blog system, see docs/blog/).
--
-- One row per generated article. The model's structured output (`doc`) is
-- stored alongside the rendered HTML so the body can be re-rendered when the
-- hero image arrives or product prices refresh — product cards are always
-- rebuilt from catalog truth (products table), never from model output.
--
-- status: draft -> in_review -> published. A human flips it; the publisher
-- route additionally sits behind the BLOG_PUBLISH_ENABLED master env switch
-- (same approval-gate pattern as price push / social publish).

do $$ begin
  create type public.blog_status as enum ('draft', 'in_review', 'published');
exception when duplicate_object then null; end $$;

create table if not exists public.blog_posts (
  id                bigserial   primary key,
  slug              text        not null unique,
  title             text        not null,
  keyword           text        not null,           -- primary BG keyword
  post_type         text        not null,           -- recipe | roundup | guide
  cluster           text,                           -- pillar-cluster (A..E label)
  category          text,                           -- CloudCart article category
  tags              jsonb       not null default '[]'::jsonb,
  author            text        not null default 'DrinkBring',
  meta_title        text,
  meta_description  text,
  excerpt           text,
  doc               jsonb       not null,           -- model structured output
  body_html         text        not null,           -- rendered CloudCart-ready fragment
  cover_image_url   text,                           -- AI hero (kie.ai), null until generated
  status            public.blog_status not null default 'draft',
  source            text        not null default 'ai',
  warnings          jsonb       not null default '[]'::jsonb,  -- review-gate output
  word_count        integer     not null default 0,
  brief             jsonb       not null default '{}'::jsonb,  -- the generation request
  model             text,
  cloudcart_post_id bigint,                         -- set after live publish
  published_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists blog_posts_status_idx  on public.blog_posts (status);
create index if not exists blog_posts_created_idx on public.blog_posts (created_at desc);
create index if not exists blog_posts_cluster_idx on public.blog_posts (cluster);

drop trigger if exists blog_posts_touch_updated_at on public.blog_posts;
create trigger blog_posts_touch_updated_at
before update on public.blog_posts
for each row execute function public.touch_updated_at();

alter table public.blog_posts enable row level security;

-- Reads from the dashboard; writes are server-only (service role, no anon
-- write policy) — same pattern as social_posts.
drop policy if exists blog_posts_read_all on public.blog_posts;
create policy blog_posts_read_all
on public.blog_posts
for select
to anon, authenticated
using (true);
