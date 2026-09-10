-- DrinkBring Control: change requests ("Заявки").
--
-- The client's team asks for fixes, changes and ideas from inside the panel
-- instead of over Viber. Every request is reviewed by Anchor Media before
-- anything is built: statuses move new -> accepted / rejected -> in_progress
-- -> done, and only the Anchor team (ANCHOR_TEAM_EMAILS) may move them. The
-- requester and the team talk in the comment thread under the request.
--
-- Reads: logged-in members only (this is internal talk, not shop data).
-- Writes: server-only (service role). Idempotent: safe to re-run.

do $$ begin
  create type public.request_kind as enum ('bug', 'change', 'idea');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.request_status as enum ('new', 'accepted', 'in_progress', 'done', 'rejected');
exception when duplicate_object then null; end $$;

create table if not exists public.change_requests (
  id               bigserial primary key,
  kind             public.request_kind not null default 'change',
  status           public.request_status not null default 'new',
  title            text not null,
  body             text not null,
  page_path        text,            -- where the requester was when they wrote it
  page_title       text,
  screenshot_url   text,
  priority         text not null default 'normal' check (priority in ('normal', 'high')),
  author_user_id   uuid references auth.users (id) on delete set null,
  author_name      text,
  author_email     text,
  decision_note    text,            -- Anchor's reply shown to the requester
  decided_by_email text,
  decided_at       timestamptz,
  done_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.change_request_comments (
  id               bigserial primary key,
  request_id       bigint not null references public.change_requests (id) on delete cascade,
  author_user_id   uuid references auth.users (id) on delete set null,
  author_name      text,
  author_email     text,
  is_anchor        boolean not null default false,
  body             text not null,
  created_at       timestamptz not null default now()
);

create index if not exists change_requests_status_idx on public.change_requests (status, created_at desc);
create index if not exists change_request_comments_request_idx on public.change_request_comments (request_id, created_at);

drop trigger if exists change_requests_touch_updated_at on public.change_requests;
create trigger change_requests_touch_updated_at
before update on public.change_requests
for each row execute function public.touch_updated_at();

alter table public.change_requests enable row level security;
alter table public.change_request_comments enable row level security;

drop policy if exists change_requests_read_members on public.change_requests;
create policy change_requests_read_members on public.change_requests
  for select to authenticated using (true);

drop policy if exists change_request_comments_read_members on public.change_request_comments;
create policy change_request_comments_read_members on public.change_request_comments
  for select to authenticated using (true);
