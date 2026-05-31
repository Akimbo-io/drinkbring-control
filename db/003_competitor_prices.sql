-- DrinkBring Control: competitor price observations
-- One row per (product, shop, scrape_date). Daily snapshots; history kept.
-- Match between drinkbring.com products and competitor listings is done by
-- the scraper (fuzzy name+volume) and recorded in `match_confidence`.

create table if not exists public.competitor_prices (
  id                bigserial   primary key,
  product_id        bigint      not null references public.products (id) on delete cascade,
  shop_id           text        not null references public.competitor_shops (id) on delete cascade,
  scrape_date       date        not null default current_date,
  price             numeric(12, 2),                          -- null = listing missing this scrape
  currency          text        not null default 'BGN',
  url               text,                                    -- product page on competitor
  match_confidence  numeric(4, 3),                           -- 0.000..1.000 fuzzy match score
  raw_name          text,                                    -- name as it appeared on competitor
  raw_volume_ml     integer,                                 -- parsed volume in millilitres
  observed_at       timestamptz not null default now(),
  unique (product_id, shop_id, scrape_date)
);

create index if not exists competitor_prices_product_idx     on public.competitor_prices (product_id);
create index if not exists competitor_prices_shop_idx        on public.competitor_prices (shop_id);
create index if not exists competitor_prices_scrape_date_idx on public.competitor_prices (scrape_date desc);
create index if not exists competitor_prices_product_date_idx
  on public.competitor_prices (product_id, scrape_date desc);

alter table public.competitor_prices enable row level security;

drop policy if exists competitor_prices_read_all on public.competitor_prices;
create policy competitor_prices_read_all
on public.competitor_prices
for select
to anon, authenticated
using (true);

-- A convenience view: latest price per (product, shop) for the "Цени днес" table.
create or replace view public.competitor_prices_latest as
select distinct on (product_id, shop_id)
  product_id, shop_id, scrape_date, price, currency, url, match_confidence
from public.competitor_prices
order by product_id, shop_id, scrape_date desc;
