-- DrinkBring Control: competitor stock flag.
--
-- Three shops (drinkstrade, avanti, partydrinks) keep out-of-stock bottles in
-- their category listing WITH a price. We scrape that price nightly, so an
-- unavailable competitor could win the comparison. Record an in_stock flag at
-- scrape time and exclude out-of-stock offers on read. Default true so every
-- existing row, and every shop we cannot detect, stays counted (fail-open).

alter table public.competitor_products_raw
  add column if not exists in_stock boolean not null default true;

alter table public.competitor_prices
  add column if not exists in_stock boolean not null default true;

-- Raw upsert carries in_stock (blank/absent coalesces to true = fail-open).
create or replace function public.competitor_products_raw_upsert(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_products_raw
    (shop_id, url, name, price, currency, volume_ml, abv, brand, category, image, raw, in_stock)
  select
    r->>'shop_id',
    r->>'url',
    r->>'name',
    nullif(r->>'price','')::numeric,
    coalesce(r->>'currency', 'BGN'),
    nullif(r->>'volume_ml','')::integer,
    nullif(r->>'abv','')::numeric,
    r->>'brand',
    r->>'category',
    r->>'image',
    r->'raw',
    coalesce((nullif(r->>'in_stock',''))::boolean, true)
  from jsonb_array_elements(p_rows) r
  on conflict (shop_id, url) do update set
    name       = excluded.name,
    price      = excluded.price,
    currency   = excluded.currency,
    volume_ml  = coalesce(excluded.volume_ml, public.competitor_products_raw.volume_ml),
    abv        = coalesce(excluded.abv, public.competitor_products_raw.abv),
    brand      = coalesce(excluded.brand, public.competitor_products_raw.brand),
    category   = coalesce(excluded.category, public.competitor_products_raw.category),
    image      = coalesce(excluded.image, public.competitor_products_raw.image),
    raw        = excluded.raw,
    in_stock   = excluded.in_stock,
    scraped_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Prices record carries in_stock too.
create or replace function public.competitor_prices_record(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_prices
    (product_id, shop_id, scrape_date, price, currency, url, match_confidence, raw_name, raw_volume_ml, in_stock)
  select
    (r->>'product_id')::bigint,
    r->>'shop_id',
    coalesce(nullif(r->>'scrape_date','')::date, current_date),
    nullif(r->>'price','')::numeric,
    coalesce(r->>'currency', 'BGN'),
    r->>'url',
    nullif(r->>'match_confidence','')::numeric,
    r->>'raw_name',
    nullif(r->>'raw_volume_ml','')::integer,
    coalesce((nullif(r->>'in_stock',''))::boolean, true)
  from jsonb_array_elements(p_rows) r
  on conflict (product_id, shop_id, scrape_date) do update set
    price            = excluded.price,
    url              = excluded.url,
    match_confidence = excluded.match_confidence,
    raw_name         = excluded.raw_name,
    raw_volume_ml    = excluded.raw_volume_ml,
    in_stock         = excluded.in_stock,
    observed_at      = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Latest view exposes in_stock so the read layer can exclude OOS offers.
-- Keeps the db/026 7-day freshness window and the distinct-on-latest ordering,
-- so today's stock state wins for each (product, shop).
create or replace view public.competitor_prices_latest as
select distinct on (product_id, shop_id)
  product_id, shop_id, scrape_date, price, currency, url, match_confidence, in_stock
from public.competitor_prices
where scrape_date >= (
  select max(scrape_date) from public.competitor_prices
) - interval '7 days'
order by product_id, shop_id, scrape_date desc;
