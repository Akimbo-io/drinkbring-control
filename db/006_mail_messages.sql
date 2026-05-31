-- DrinkBring Control: mail triage (the /mail screen)
-- Plamen's inbox, categorised by AI for fast triage.

do $$ begin
  create type public.mail_category as enum (
    'order', 'supplier', 'complaint', 'inquiry', 'marketing', 'other'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.mail_status as enum ('unread', 'read', 'replied', 'archived');
exception when duplicate_object then null; end $$;

create table if not exists public.mail_messages (
  id          bigserial      primary key,
  external_id text           unique,                 -- Gmail/Google id, stable
  from_email  text           not null,
  from_name   text,
  subject     text,
  preview     text,                                  -- first ~280 chars of body
  body        text,
  category    public.mail_category  not null default 'other',
  status      public.mail_status    not null default 'unread',
  importance  integer        default 0,              -- -2..+2 priority hint
  received_at timestamptz   not null,
  ai_summary  text,                                  -- short Bulgarian summary
  ai_action   text,                                  -- suggested reply / next step
  created_at  timestamptz   not null default now(),
  updated_at  timestamptz   not null default now()
);

create index if not exists mail_messages_category_idx     on public.mail_messages (category);
create index if not exists mail_messages_status_idx       on public.mail_messages (status);
create index if not exists mail_messages_received_idx     on public.mail_messages (received_at desc);
create index if not exists mail_messages_importance_idx   on public.mail_messages (importance desc, received_at desc);

drop trigger if exists mail_messages_touch_updated_at on public.mail_messages;
create trigger mail_messages_touch_updated_at
before update on public.mail_messages
for each row execute function public.touch_updated_at();

alter table public.mail_messages enable row level security;

drop policy if exists mail_messages_read_all on public.mail_messages;
create policy mail_messages_read_all
on public.mail_messages
for select
to anon, authenticated
using (true);
