-- DrinkBring Control: staging table for raw scraped competitor products.
--
-- The scraper writes EVERY product it sees here, matched or not. A separate
-- matching pass populates `competitor_prices` (which requires a real
-- product_id). This decoupling lets us:
--   - replay matching against a refined algorithm without re-scraping
--   - show "X products on shop Y, of which Z matched ours" diagnostics
--   - manually fix wrong matches without losing the raw observation

create table if not exists public.competitor_products_raw (
  id            bigserial primary key,
  shop_id       text        not null references public.competitor_shops (id) on delete cascade,
  url           text        not null,
  name          text        not null,
  price         numeric(12, 2),
  currency      text        not null default 'BGN',
  volume_ml     integer,
  abv           numeric(4, 2),
  brand         text,
  category      text,
  image         text,
  raw           jsonb,
  scraped_at    timestamptz not null default now(),
  -- best-guess match populated by the matcher pass
  matched_product_id bigint references public.products (id) on delete set null,
  match_confidence   numeric(4, 3),
  matched_at         timestamptz,
  unique (shop_id, url)
);

create index if not exists competitor_products_raw_shop_idx
  on public.competitor_products_raw (shop_id, scraped_at desc);
create index if not exists competitor_products_raw_match_idx
  on public.competitor_products_raw (matched_product_id)
  where matched_product_id is not null;
create index if not exists competitor_products_raw_unmatched_idx
  on public.competitor_products_raw (shop_id)
  where matched_product_id is null;

alter table public.competitor_products_raw enable row level security;

drop policy if exists competitor_products_raw_read_all
  on public.competitor_products_raw;
create policy competitor_products_raw_read_all
  on public.competitor_products_raw
  for select to anon, authenticated using (true);

-- Bulk upsert RPC — scraper hits this once per shop+page batch.
-- Matched fields are preserved on conflict so the matcher doesn't lose work
-- when the scraper re-runs.
create or replace function public.competitor_products_raw_upsert(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_products_raw
    (shop_id, url, name, price, currency, volume_ml, abv, brand, category, image, raw)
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
    r->'raw'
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
    scraped_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- After matching, write to competitor_prices for the daily snapshot.
-- Idempotent on (product_id, shop_id, scrape_date).
create or replace function public.competitor_prices_record(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  insert into public.competitor_prices
    (product_id, shop_id, scrape_date, price, currency, url, match_confidence, raw_name, raw_volume_ml)
  select
    (r->>'product_id')::bigint,
    r->>'shop_id',
    coalesce(nullif(r->>'scrape_date','')::date, current_date),
    nullif(r->>'price','')::numeric,
    coalesce(r->>'currency', 'BGN'),
    r->>'url',
    nullif(r->>'match_confidence','')::numeric,
    r->>'raw_name',
    nullif(r->>'raw_volume_ml','')::integer
  from jsonb_array_elements(p_rows) r
  on conflict (product_id, shop_id, scrape_date) do update set
    price            = excluded.price,
    url              = excluded.url,
    match_confidence = excluded.match_confidence,
    raw_name         = excluded.raw_name,
    raw_volume_ml    = excluded.raw_volume_ml,
    observed_at      = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Write the match result back to the raw row.
create or replace function public.competitor_products_raw_mark_matched(
  p_id          bigint,
  p_product_id  bigint,
  p_confidence  numeric
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.competitor_products_raw
  set matched_product_id = p_product_id,
      match_confidence   = p_confidence,
      matched_at         = now()
  where id = p_id;
end;
$$;

revoke all on function public.competitor_products_raw_upsert(jsonb) from public;
revoke all on function public.competitor_prices_record(jsonb) from public;
revoke all on function public.competitor_products_raw_mark_matched(bigint, bigint, numeric) from public;
grant execute on function public.competitor_products_raw_upsert(jsonb) to anon, authenticated;
grant execute on function public.competitor_prices_record(jsonb) to anon, authenticated;
grant execute on function public.competitor_products_raw_mark_matched(bigint, bigint, numeric) to anon, authenticated;
