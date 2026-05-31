-- DrinkBring Control: products table
-- Mirrors the shape of data/products.jsonl produced by scripts/scrape-drinkbring.mjs.
-- One row per public product URL on drinkbring.com.

create table if not exists public.products (
  id            bigserial primary key,
  url           text        not null unique,
  -- NOTE: `sku` is NOT unique. drinkbring.com's scrape has duplicate skus
  -- across different urls (e.g. sku 2 = Baileys 2-bottle bundle AND Nikka
  -- Taketsuru). The natural key is `url`. Indexed below for lookup.
  sku           text,
  name          text        not null,
  description   text,
  category      text,
  brand_name    text,
  brand_url     text,
  brand_image   text,
  image         text,
  price         numeric(12, 2),
  currency      text default 'EUR',
  availability  text,                       -- InStock | OutOfStock | etc.
  release_date  timestamptz,
  weight_kg     numeric(8, 3),
  scraped_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists products_sku_idx          on public.products (sku);
create index if not exists products_category_idx     on public.products (category);
create index if not exists products_brand_idx        on public.products (brand_name);
create index if not exists products_availability_idx on public.products (availability);
create index if not exists products_price_idx        on public.products (price);

-- Touch updated_at on every UPDATE
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists products_touch_updated_at on public.products;
create trigger products_touch_updated_at
before update on public.products
for each row execute function public.touch_updated_at();

-- RLS: dashboard reads via anon key, writes only via service role
alter table public.products enable row level security;

drop policy if exists products_read_all on public.products;
create policy products_read_all
on public.products
for select
to anon, authenticated
using (true);

-- No insert/update/delete policies for anon, so only service_role can write
-- (service_role bypasses RLS by default).
