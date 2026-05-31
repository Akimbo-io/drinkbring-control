-- DrinkBring Control: link products to their live CloudCart row.
--
-- After Phase 1 sync, every product has:
--   cloudcart_id          -> the product PK on their side (for PATCH later)
--   cloudcart_synced_at   -> when we last pulled their state
--   cloudcart_pushed_at   -> when we last sent ai_description back (Phase 2)
--   cloudcart_raw         -> the full attributes blob (debug + future fields
--                            we haven't modelled yet, without re-fetching)
--
-- Unique on cloudcart_id is partial so existing rows (NULL cloudcart_id)
-- don't collide before they're matched up by url.

alter table public.products
  add column if not exists cloudcart_id          bigint,
  add column if not exists cloudcart_pushed_at   timestamptz,
  add column if not exists cloudcart_synced_at   timestamptz,
  add column if not exists cloudcart_raw         jsonb;

create unique index if not exists products_cloudcart_id_unique
  on public.products (cloudcart_id)
  where cloudcart_id is not null;

create index if not exists products_cloudcart_synced_idx
  on public.products (cloudcart_synced_at);
