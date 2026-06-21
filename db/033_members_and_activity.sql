-- DrinkBring Control: team members + unified activity log
--
-- Two foundations for running the dashboard with multiple workers:
--
--   1. profiles         — one row per auth user: display name + role
--                         (owner | worker). Owners manage members; workers do
--                         the day-to-day. Auto-created for every auth user.
--   2. activity_events  — append-only audit trail of everything anyone does.
--                         Every action route writes one row via activity_log()
--                         which stamps auth.uid(), so each event is attributable
--                         to the worker who did it (or to "Система" for the
--                         nightly cron, where there is no logged-in user).
--
-- Plus a one-time backfill of the existing per-feature logs (description/price
-- pushes, blog, social) so the Дневник keeps its history instead of looking
-- empty on first deploy.
--
-- Idempotent: safe to re-run. The backfill only fires while activity_events is
-- still empty.

-- ============================================================================
-- 1. profiles
-- ============================================================================
create table if not exists public.profiles (
  user_id      uuid        primary key references auth.users (id) on delete cascade,
  display_name text,
  role         text        not null default 'worker' check (role in ('owner', 'worker')),
  active       boolean     not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
before update on public.profiles
for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;

-- Every logged-in user may read profiles: names + roles power the Дневник
-- actor column and the members list. No PII here beyond the display name —
-- emails live in auth.users, which only the service role can read.
drop policy if exists profiles_read_all on public.profiles;
create policy profiles_read_all
  on public.profiles
  for select
  to authenticated
  using (true);

-- No insert/update/delete policy → direct client writes are denied. All writes
-- go through SECURITY DEFINER RPCs (role changes) or the service-role client
-- (invite), so a worker can never promote themselves to owner.

-- Auto-create a profile whenever an auth user appears. Covers users created
-- directly in the Supabase dashboard as well as via the invite flow. The very
-- first user to exist becomes the owner; everyone after is a worker.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id, display_name, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'display_name', ''), split_part(new.email, '@', 1)),
    case when (select count(*) from public.profiles) = 0 then 'owner' else 'worker' end
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Backfill profiles for users who predate this migration. Oldest account = owner.
insert into public.profiles (user_id, display_name, role)
select u.id,
       split_part(u.email, '@', 1),
       case when u.id = (select id from auth.users order by created_at asc limit 1)
            then 'owner' else 'worker' end
from auth.users u
on conflict (user_id) do nothing;

-- ============================================================================
-- 2. activity_events
-- ============================================================================
create table if not exists public.activity_events (
  id            bigserial   primary key,
  actor_user_id uuid        references auth.users (id) on delete set null, -- null = system/automated
  action        text        not null,                 -- 'price.push', 'description.push', 'blog.publish', 'member.invite', 'auth.login', …
  entity_type   text,                                 -- 'product', 'blog_post', 'social_post', 'shop', 'member', …
  entity_id     text,                                 -- free-form id (cloudcart id, slug, user_id, …)
  entity_label  text,                                 -- human label snapshot (product name, article title)
  url           text,                                 -- public url where one exists
  summary       text,                                 -- short human description
  before_text   text,
  after_text    text,
  mode          text        check (mode in ('проба', 'на живо')), -- null where not applicable
  status        text,                                 -- 'pushed','dry_run','reverted','failed','published','done', …
  metadata      jsonb       not null default '{}'::jsonb,         -- revert payload, counts, etc.
  created_at    timestamptz not null default now()
);

create index if not exists activity_events_created_idx on public.activity_events (created_at desc);
create index if not exists activity_events_actor_idx   on public.activity_events (actor_user_id, created_at desc);
create index if not exists activity_events_action_idx  on public.activity_events (action, created_at desc);

alter table public.activity_events enable row level security;

drop policy if exists activity_events_read_all on public.activity_events;
create policy activity_events_read_all
  on public.activity_events
  for select
  to authenticated
  using (true);

-- Inserts go only through activity_log() (below). No direct insert policy.

-- Single writer RPC. SECURITY DEFINER so it can insert past RLS, but it always
-- stamps actor_user_id = auth.uid() — a caller cannot forge another user. When
-- there is no session (the nightly cron posts with a secret, not a user JWT)
-- auth.uid() is null and the event is recorded as a system action.
create or replace function public.activity_log(
  p_action       text,
  p_entity_type  text  default null,
  p_entity_id    text  default null,
  p_entity_label text  default null,
  p_url          text  default null,
  p_summary      text  default null,
  p_before       text  default null,
  p_after        text  default null,
  p_mode         text  default null,
  p_status       text  default null,
  p_metadata     jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  insert into public.activity_events
    (actor_user_id, action, entity_type, entity_id, entity_label, url,
     summary, before_text, after_text, mode, status, metadata)
  values
    (auth.uid(), p_action, p_entity_type, p_entity_id, p_entity_label, p_url,
     p_summary, p_before, p_after, p_mode, p_status, coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

-- anon is granted too so machine endpoints (cron, posting with the anon key and
-- no user session) can record system events — they can only ever write a null
-- actor, same exposure as competitor_prices_record (db/018).
revoke all on function public.activity_log(text, text, text, text, text, text, text, text, text, text, jsonb) from public;
grant execute on function public.activity_log(text, text, text, text, text, text, text, text, text, text, jsonb)
  to anon, authenticated;

-- ============================================================================
-- 3. One-time backfill from the existing per-feature logs
-- ============================================================================
do $$
begin
  if (select count(*) from public.activity_events) = 0 then

    -- AI description pushes (db/017)
    insert into public.activity_events
      (actor_user_id, action, entity_type, entity_id, entity_label,
       before_text, after_text, mode, status, created_at)
    select l.user_id, 'description.push', 'product', l.cloudcart_id::text, p.name,
           l.previous_text, l.pushed_text,
           case when l.dry_run then 'проба' else 'на живо' end,
           l.status::text, l.created_at
    from public.products_push_log l
    left join public.products p on p.id = l.product_id;

    -- Competitor-driven price changes (db/023)
    insert into public.activity_events
      (actor_user_id, action, entity_type, entity_id, entity_label,
       before_text, after_text, mode, status, metadata, created_at)
    select l.user_id, 'price.push', 'product', l.cloudcart_id::text, p.name,
           case when l.previous_price_eur is not null
                then to_char(l.previous_price_eur, 'FM999990.00') || ' €' end,
           case when l.pushed_price_eur is not null
                then to_char(l.pushed_price_eur, 'FM999990.00') || ' €' end,
           case when l.dry_run then 'проба' else 'на живо' end,
           l.status::text,
           jsonb_build_object(
             'cloudcart_id', l.cloudcart_id,
             'variant_id', l.variant_id,
             'previous_price_eur', l.previous_price_eur,
             'pushed_price_eur', l.pushed_price_eur
           ),
           l.created_at
    from public.price_push_log l
    left join public.products p on p.id = l.product_id;

    -- Published blog articles (db/027)
    insert into public.activity_events
      (actor_user_id, action, entity_type, entity_id, entity_label, url,
       after_text, mode, status, created_at)
    select null, 'blog.publish', 'blog_post', b.id::text, b.title,
           'https://drinkbring.com/article/' || b.slug,
           'Публикувана статия', 'на живо', 'published',
           coalesce(b.published_at, b.created_at)
    from public.blog_posts b
    where b.status = 'published';

    -- Social posts, published or failed (db/004)
    insert into public.activity_events
      (actor_user_id, action, entity_type, entity_id, entity_label,
       after_text, mode, status, created_at)
    select null, 'social.publish', 'social_post', s.id::text,
           'Публикация в ' || s.channel, s.caption, 'на живо',
           case when s.status = 'failed' then 'failed' else 'published' end,
           coalesce(s.published_at, s.updated_at, s.created_at)
    from public.social_posts s
    where s.status in ('published', 'failed');

  end if;
end $$;
