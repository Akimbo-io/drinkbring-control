-- DrinkBring Control: monthly social content plan (Приложение 1, A.3.1).
--
-- The contract promises a monthly plan of recommended posts per channel
-- (text, visual, recommended time, audience). Until now the social module was
-- purely reactive: one post at a time, no forward calendar. A plan is one row
-- per month; its slots are the recommended posts. Approving a slot turns it
-- into a social_posts draft through the existing queue (slot.post_id links
-- back), so publishing keeps its single approval gate.
--
-- Reads from the dashboard; writes are server-only (service role).
-- Idempotent: safe to re-run.

do $$ begin
  create type public.plan_slot_kind as enum ('photo', 'video', 'carousel');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.plan_slot_status as enum ('planned', 'drafted', 'skipped');
exception when duplicate_object then null; end $$;

create table if not exists public.content_plans (
  id           bigserial primary key,
  month        date not null,                 -- first day of the month
  status       text not null default 'draft', -- draft | approved
  lead         text,                          -- Claude's two-sentence framing of the month
  themes       jsonb not null default '[]'::jsonb, -- [{week, theme, why}]
  model        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (month)
);

create table if not exists public.content_plan_slots (
  id            bigserial primary key,
  plan_id       bigint not null references public.content_plans (id) on delete cascade,
  slot_at       timestamptz not null,          -- recommended publish time (Sofia)
  channels      text[] not null default '{facebook,instagram}',
  kind          public.plan_slot_kind not null default 'photo',
  product_id    bigint references public.products (id) on delete set null,
  product_name  text,
  theme         text,
  caption       text,                          -- ready-to-edit Bulgarian caption
  visual_brief  text,                          -- what the picture / video shows
  audience      text,                          -- who this is for
  rationale     text,                          -- why this product, this week
  status        public.plan_slot_status not null default 'planned',
  post_id       bigint references public.social_posts (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists content_plan_slots_plan_idx on public.content_plan_slots (plan_id, slot_at);
create index if not exists content_plans_month_idx on public.content_plans (month desc);

drop trigger if exists content_plans_touch_updated_at on public.content_plans;
create trigger content_plans_touch_updated_at
before update on public.content_plans
for each row execute function public.touch_updated_at();

drop trigger if exists content_plan_slots_touch_updated_at on public.content_plan_slots;
create trigger content_plan_slots_touch_updated_at
before update on public.content_plan_slots
for each row execute function public.touch_updated_at();

alter table public.content_plans enable row level security;
alter table public.content_plan_slots enable row level security;

drop policy if exists content_plans_read_all on public.content_plans;
create policy content_plans_read_all on public.content_plans
  for select to anon, authenticated using (true);

drop policy if exists content_plan_slots_read_all on public.content_plan_slots;
create policy content_plan_slots_read_all on public.content_plan_slots
  for select to anon, authenticated using (true);
