-- DrinkBring Control: EUR normalization (Bulgaria's 2026-01-01 euro switch).
--
-- Discovery (2026-06-12): products.price is EUR — CloudCart switched the shop
-- to EUR with the euro adoption (orders API returns currency:'EUR'; variant
-- cents are euro cents). But the competitor scrapers parsed the лв figure
-- from dual-display competitor sites, so EVERY price comparison (undercut
-- flags, market avg/max, trends, suggestions) compared EUR against BGN —
-- a systematic ~1.956× error. Verified: perfect-match pairs showed ratio
-- exactly 1.956 (e.g. Woodford Double Oaked: ours 49.08 vs "their" 95.99).
--
-- Code side (same commit): parsePriceEur prefers the € figure and converts
-- лв at the statutory rate; the match stage converts BGN-tagged raw rows;
-- the read layer (src/lib/competitors.ts) normalizes any straggler BGN rows
-- written by not-yet-redeployed cron code.
--
-- Statutory rate: 1 EUR = 1.95583 BGN (fixed by law — conversion is exact).

-- 1. products: values were always EUR, only the tag was wrong.
update public.products
set currency = 'EUR'
where currency = 'BGN';

-- 2. competitor_prices history: values truly BGN → convert. Idempotent by
--    the currency tag (safe to re-run after the prod redeploy to clean up
--    any rows the old cron code wrote in between).
update public.competitor_prices
set price    = round(price / 1.95583, 2),
    currency = 'EUR'
where currency = 'BGN';

-- 3. competitor_products_raw: intentionally NOT converted. Rows refresh on
--    every scrape (new code writes EUR-tagged), and the match stage converts
--    BGN-tagged rows on the fly — converting here would double-convert if an
--    old-code scrape re-tagged a row BGN afterwards.

-- 4. price_push_log: the _bgn column names were always mislabeled (values
--    came from CloudCart variant euro-cents). Table is empty — rename freely.
alter table public.price_push_log rename column previous_price_bgn    to previous_price_eur;
alter table public.price_push_log rename column pushed_price_bgn      to pushed_price_eur;
alter table public.price_push_log rename column lowest_competitor_bgn to lowest_competitor_eur;

-- Param names are part of the PostgREST RPC contract → drop + recreate.
drop function if exists public.price_push_log_insert(
  bigint, bigint, public.push_status, boolean, numeric, numeric, numeric, integer, text);

create or replace function public.price_push_log_insert(
  p_cloudcart_id           bigint,
  p_variant_id             bigint,
  p_status                 public.push_status,
  p_dry_run                boolean,
  p_previous_price_eur     numeric,
  p_pushed_price_eur       numeric,
  p_lowest_competitor_eur  numeric,
  p_http_status            integer,
  p_error_message          text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id bigint;
  v_id bigint;
begin
  select id into v_product_id from public.products where cloudcart_id = p_cloudcart_id;
  insert into public.price_push_log
    (product_id, cloudcart_id, variant_id, status, dry_run,
     previous_price_eur, pushed_price_eur, lowest_competitor_eur,
     http_status, error_message, user_id)
  values
    (v_product_id, p_cloudcart_id, p_variant_id, p_status, p_dry_run,
     p_previous_price_eur, p_pushed_price_eur, p_lowest_competitor_eur,
     p_http_status, p_error_message, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.price_push_log_insert(bigint, bigint, public.push_status, boolean, numeric, numeric, numeric, integer, text) from public;
grant execute on function public.price_push_log_insert(bigint, bigint, public.push_status, boolean, numeric, numeric, numeric, integer, text)
  to anon, authenticated;
