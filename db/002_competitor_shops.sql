-- DrinkBring Control: competitor shops
-- Curated list of Bulgarian online alcohol retailers we monitor for prices.
-- ~12 shops at MVP; can grow without schema changes.

create table if not exists public.competitor_shops (
  id          text        primary key,           -- short slug, e.g. 'whiskystore'
  name        text        not null,              -- display name
  domain      text        not null,              -- e.g. 'whiskystore.bg'
  url         text,                              -- canonical homepage url
  country     text        default 'BG',
  scraper     text,                              -- handle of the scrape strategy
  active      boolean     not null default true, -- include in daily scrape?
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists competitor_shops_active_idx on public.competitor_shops (active);

drop trigger if exists competitor_shops_touch_updated_at on public.competitor_shops;
create trigger competitor_shops_touch_updated_at
before update on public.competitor_shops
for each row execute function public.touch_updated_at();

alter table public.competitor_shops enable row level security;

drop policy if exists competitor_shops_read_all on public.competitor_shops;
create policy competitor_shops_read_all
on public.competitor_shops
for select
to anon, authenticated
using (true);

-- Seed: the 12 BG online alcohol retailers Frina named at the discovery call.
-- Idempotent — ON CONFLICT DO NOTHING means re-running is safe.
insert into public.competitor_shops (id, name, domain, active) values
  ('sid',           'Sid-shop',       'sid-shop.com',     true),
  ('nokov',         'Ноков и Син',    'nokovsin.com',     true),
  ('whiskeybrands', 'Whiskey Brands', 'whiskeybrands.bg', true),
  ('didico',        'Didico',         'didico.bg',        true),
  ('partydrinks',   'PartyDrinks',    'partydrinks.bg',   true),
  ('avanti',        'Avanti',         'avanti.bg',        true),
  ('whiskystore',   'WhiskyStore',    'whiskystore.bg',   true),
  ('meik98',        'Меик 98',        'meik98.bg',        true),
  ('drinkstrade',   'DrinksTrade',    'drinkstrade.bg',   true),
  ('vinbg',         'VinBG',          'vinbg.com',        true),
  ('alkomag',       'Alko Maximum',   'alkomag.bg',       true),
  ('alkomania',     'Alkomania',      'alkomania.bg',     true)
on conflict (id) do nothing;
