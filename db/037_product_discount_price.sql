-- DrinkBring Control: store each product's STOREFRONT discounted price.
--
-- Why a separate field: CloudCart applies catalog promotions at the storefront,
-- NOT on the product/variant the admin API returns. So products.price (synced
-- from price_from) is the REGULAR price, while the price a customer actually
-- pays can be lower (e.g. Johnnie Walker Blue Label: regular 229.57€, sells at
-- 163.00€). The /competitors comparison must judge us at the effective price.
--
-- discount_price = the effective (discounted) price when a product is on a
-- catalog promotion; NULL when it sells at the regular price. Populated by the
-- daily cron's "discounts" stage, which reads drinkbring.com category pages
-- (each embeds {id, price, discount_price} per product). See
-- src/lib/scrape/drinkbring-discounts.mjs.

alter table public.products
  add column if not exists discount_price      numeric(12, 2),
  add column if not exists discount_synced_at  timestamptz;

-- Only discounted products are read back (competitors.ts fetchDiscountMap),
-- so a partial index keeps that lookup cheap.
create index if not exists products_discount_price_idx
  on public.products (discount_price)
  where discount_price is not null;

-- Bulk writer for the discounts stage. Each row: { cloudcart_id, discount_price }
-- where discount_price is the effective price (number) or null (no promotion →
-- clears any stale discount). Matched to products by cloudcart_id.
create or replace function public.products_discounts_record(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_count int;
begin
  update public.products p
  set discount_price     = nullif(r->>'discount_price','')::numeric,
      discount_synced_at = now()
  from jsonb_array_elements(p_rows) r
  where p.cloudcart_id = (r->>'cloudcart_id')::bigint;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.products_discounts_record(jsonb) from public;
grant execute on function public.products_discounts_record(jsonb) to anon, authenticated;

-- Daily pg_cron fire for the storefront discount sweep. Mirrors
-- _blog_autodraft_fire (db/032): SECURITY DEFINER net.http_post to the Vercel
-- route with the shared X-Cron-Secret. Scheduled at 02:00 UTC (05:00 Sofia),
-- clear of the 03:00 sync. 404s until the next prod deploy ships the route;
-- starts working automatically once deployed.
create or replace function public._discount_sync_fire()
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request_id bigint;
  v_url    text := 'https://drinkbring-dashboard.vercel.app/api/cron/sync-discounts';
  v_secret text := 'ef8ca8f69f255c94582b015336407ca33e2c921c8acaecf4e956e2ceefde80e3';
begin
  select net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', v_secret
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 300000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

-- Schedule by name (create-or-replace). Apply live via MCP/SQL editor
-- alongside this migration:
--   select cron.schedule(
--     'drinkbring-discount-sync',
--     '0 2 * * *',
--     $job$ select public._discount_sync_fire(); $job$
--   );
