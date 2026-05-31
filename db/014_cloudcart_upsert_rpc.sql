-- DrinkBring Control: bulk-upsert from CloudCart into products.
--
-- The sync script runs with anon credentials (we don't ship a service-role
-- key on the dev box). Without a SECURITY DEFINER RPC, anon would have no
-- write access to products, since the table's only policy is anon-read.
--
-- The RPC takes one batch of rows as JSON and either inserts or updates by
-- `url` (the natural key). It deliberately does NOT touch ai_description /
-- ai_enriched_at — those are our authored fields. It also preserves any
-- existing sku rather than overwriting with CloudCart's product id.

create or replace function public.products_cloudcart_upsert(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.products (
    url, sku, name, description, category, brand_name, image,
    price, currency, availability, scraped_at,
    cloudcart_id, cloudcart_raw, cloudcart_synced_at
  )
  select
    r->>'url',
    r->>'sku',
    r->>'name',
    r->>'description',
    r->>'category',
    r->>'brand_name',
    r->>'image',
    nullif(r->>'price', '')::numeric,
    coalesce(r->>'currency', 'BGN'),
    r->>'availability',
    coalesce(nullif(r->>'scraped_at','')::timestamptz, now()),
    nullif(r->>'cloudcart_id', '')::bigint,
    r->'cloudcart_raw',
    now()
  from jsonb_array_elements(p_rows) r
  on conflict (url) do update set
    name                = excluded.name,
    description         = excluded.description,
    category            = excluded.category,
    brand_name          = excluded.brand_name,
    image               = excluded.image,
    price               = excluded.price,
    currency            = excluded.currency,
    availability        = excluded.availability,
    cloudcart_id        = excluded.cloudcart_id,
    cloudcart_raw       = excluded.cloudcart_raw,
    cloudcart_synced_at = excluded.cloudcart_synced_at,
    -- Preserve sku if we already had one
    sku                 = coalesce(public.products.sku, excluded.sku);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.products_cloudcart_upsert(jsonb) from public;
grant execute on function public.products_cloudcart_upsert(jsonb)
  to anon, authenticated;
