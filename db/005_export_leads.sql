-- DrinkBring Control: export markets + B2B leads (the /export screen)
-- One row per target export market (country/region) and per inbound/outbound lead.

create table if not exists public.export_markets (
  id          text         primary key,           -- short slug, e.g. 'de'
  name        text         not null,              -- 'Германия'
  flag_emoji  text,                                -- '🇩🇪'
  notes       text,
  active      boolean      not null default true,
  created_at  timestamptz  not null default now(),
  updated_at  timestamptz  not null default now()
);

drop trigger if exists export_markets_touch_updated_at on public.export_markets;
create trigger export_markets_touch_updated_at
before update on public.export_markets
for each row execute function public.touch_updated_at();

alter table public.export_markets enable row level security;

drop policy if exists export_markets_read_all on public.export_markets;
create policy export_markets_read_all
on public.export_markets
for select
to anon, authenticated
using (true);

-- ---------------------------------------------------------------------------

do $$ begin
  create type public.lead_stage as enum (
    'new', 'qualifying', 'sample_sent', 'negotiation', 'won', 'lost'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.export_leads (
  id           bigserial      primary key,
  market_id    text           references public.export_markets (id) on delete set null,
  company      text           not null,
  contact_name text,
  email        text,
  phone        text,
  stage        public.lead_stage  not null default 'new',
  value_eur    numeric(14, 2),
  notes        text,
  next_action  text,
  next_action_at timestamptz,
  created_at   timestamptz   not null default now(),
  updated_at   timestamptz   not null default now()
);

create index if not exists export_leads_market_idx on public.export_leads (market_id);
create index if not exists export_leads_stage_idx  on public.export_leads (stage);
create index if not exists export_leads_next_idx   on public.export_leads (next_action_at);

drop trigger if exists export_leads_touch_updated_at on public.export_leads;
create trigger export_leads_touch_updated_at
before update on public.export_leads
for each row execute function public.touch_updated_at();

alter table public.export_leads enable row level security;

drop policy if exists export_leads_read_all on public.export_leads;
create policy export_leads_read_all
on public.export_leads
for select
to anon, authenticated
using (true);
