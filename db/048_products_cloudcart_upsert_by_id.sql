-- DrinkBring Control: mirror CloudCart products by their STABLE cloudcart_id.
--
-- Bug this fixes (the daily sync-all "sync" stage failing every run):
--   The previous upsert keyed on `url` (`on conflict (url)`), but `products`
--   also has a unique index on `cloudcart_id`. CloudCart's url_handle is
--   mutable, so when a product is renamed (e.g. cloudcart_id 5108 "Aberlour 12"
--   → url_handle gained "-non-chill-filtered"), the same cloudcart_id arrives
--   with a NEW url. `on conflict (url)` doesn't match the new url, the row takes
--   the INSERT path, and hits products_cloudcart_id_unique. The whole batch is
--   atomic, so one renamed product on page 1 fails the entire sync stage — and
--   it stays stuck every day because the mirror never gets the new url.
--
-- Fix: upsert on the stable `cloudcart_id` (the CloudCart product identity) and
-- write the fresh url via the UPDATE. First free any url that is moving to a
-- different product this batch: `url` is NOT NULL + unique, so park the stale
-- holder on a unique "moved:<id>" marker; it gets its correct url back when its
-- own cloudcart_id is synced. Rows with no cloudcart_id (one legacy manual row)
-- are simply not sent by the sync, so they are left untouched.
--
-- Still SECURITY DEFINER (the sync runs as anon) and still preserves the
-- authored `sku` and never touches ai_description / ai_enriched_at.

create or replace function public.products_cloudcart_upsert(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  -- Release a url that's about to move to a different CloudCart product this
  -- batch, so the cloudcart_id-keyed upsert below can set the new url without
  -- tripping the url unique index.
  update public.products p
     set url = 'moved:' || p.id::text
    from jsonb_array_elements(p_rows) r
   where p.url = r->>'url'
     and nullif(r->>'cloudcart_id', '') is not null
     and p.cloudcart_id is distinct from nullif(r->>'cloudcart_id', '')::bigint;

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
    coalesce(nullif(r->>'scraped_at', '')::timestamptz, now()),
    nullif(r->>'cloudcart_id', '')::bigint,
    r->'cloudcart_raw',
    now()
  from jsonb_array_elements(p_rows) r
  where nullif(r->>'cloudcart_id', '') is not null
  on conflict (cloudcart_id) where cloudcart_id is not null do update set
    url                 = excluded.url,
    name                = excluded.name,
    description         = excluded.description,
    category            = excluded.category,
    brand_name          = excluded.brand_name,
    image               = excluded.image,
    price               = excluded.price,
    currency            = excluded.currency,
    availability        = excluded.availability,
    cloudcart_raw       = excluded.cloudcart_raw,
    cloudcart_synced_at = excluded.cloudcart_synced_at,
    -- Preserve an sku we already had rather than overwriting with CloudCart's.
    sku                 = coalesce(public.products.sku, excluded.sku);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.products_cloudcart_upsert(jsonb) from public;
grant execute on function public.products_cloudcart_upsert(jsonb) to anon, authenticated;
