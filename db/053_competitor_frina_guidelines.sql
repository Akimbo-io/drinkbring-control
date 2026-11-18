-- DrinkBring Control: Frina's competitor-agent guidelines (2026-08-03).
--
-- 1. "Ноков и Син" off the roster (active=false): their listed "per bottle"
--    price is actually the whole-carton price, which poisons the comparison
--    (Frina's request; the same pricing gotcha was noted when the adapter was
--    added in db/039). History rows stay; the read layer additionally drops
--    offers from inactive shops so the 267 rows in the latest window vanish
--    immediately instead of aging out of the 7-day view.
--
-- 2. New price source "Меди Трейд" (VM Club, vmclub.bg): fed monthly from
--    their offer file via scripts/import-meditredi-offer.py — NOT a scraper.
--    On /competitors its price is displayed FIRST (Frina: "цената на меди
--    треди и след това втората най-добра цена"), and it is EXCLUDED from the
--    market stats (lowest/avg/rank) — it is a reference price, not one of the
--    retail competitors.
--
-- 3. competitor_priority_products: Frina's priority list ("важни да се виждат
--    първи"). Those products pin to the top of /competitors. Seeded from her
--    sheet by scripts/import-priority-products.mjs (service role).
--
-- 4. products.stock_qty: CloudCart variant stock, refreshed by the nightly
--    sync. <= 0 means the storefront shows "изчерпан" — those products drop
--    out of the comparison (Frina: sold-out on either side must not count).
--    NULL = unknown → fail-open, stays counted.
--
-- Idempotent: safe to re-run.

-- ── 1. Ноков и Син off the roster ────────────────────────────────────────────
update public.competitor_shops
   set active = false
 where id = 'nokov'
   and active is distinct from false;

-- ── 2. Меди Трейд (VM Club) as an import-fed source ──────────────────────────
insert into public.competitor_shops (id, name, domain, url, active)
values ('meditredi', 'Меди Трейд', 'vmclub.bg', 'https://vmclub.bg', true)
on conflict (id) do update
  set name   = excluded.name,
      domain = excluded.domain,
      url    = excluded.url,
      active = excluded.active;

-- ── 3. Priority products (pinned first on /competitors) ─────────────────────
create table if not exists public.competitor_priority_products (
  product_id  bigint      primary key references public.products (id) on delete cascade,
  rank        int         not null,
  -- The exact line from Frina's sheet that resolved to this product, so a
  -- wrong resolution is auditable at a glance.
  source_name text,
  added_at    timestamptz not null default now()
);

alter table public.competitor_priority_products enable row level security;

-- No PII; same read posture as the other competitor tables. Writes happen only
-- through the service-role import script (RLS bypass), so no writer policy.
drop policy if exists competitor_priority_products_read_all on public.competitor_priority_products;
create policy competitor_priority_products_read_all
  on public.competitor_priority_products
  for select to anon, authenticated using (true);

-- ── 4. Our own stock, so "изчерпан" products leave the comparison ───────────
alter table public.products
  add column if not exists stock_qty integer;

comment on column public.products.stock_qty is
  'CloudCart variant stock at last sync. <= 0 = storefront "изчерпан". NULL = unknown (fail-open: stays in the comparison).';

-- Batch writer for the sync: [{"cloudcart_id": 8548, "qty": 3}, ...].
-- Service-role only (db/045 posture) — the nightly sync is the single writer.
create or replace function public.products_set_stock(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  update public.products p
     set stock_qty = (r->>'qty')::int
    from jsonb_array_elements(p_rows) r
   where p.cloudcart_id = (r->>'cloudcart_id')::bigint;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.products_set_stock(jsonb) from public, anon, authenticated;
