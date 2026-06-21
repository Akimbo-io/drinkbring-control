-- DrinkBring Control: competitor_prices_record — keep `currency` honest on conflict.
--
-- Root cause of the 2026-06-14..21 "halved competitor prices" incident:
--   1. The deployed cron orchestrator stamped competitor_prices.currency = 'BGN'
--      while writing EUR-valued prices (it passed the raw EUR price straight
--      through). See src/lib/cron-orchestrator.ts — fixed to convert + tag EUR.
--   2. competitor_prices_record's ON CONFLICT block updated price/url/confidence
--      but NOT currency, so a stale 'BGN' tag stuck across re-records.
--   3. The read layer (src/lib/competitors.ts toEur) divides BGN rows by the
--      statutory 1.95583 rate — halving every EUR-valued-but-BGN-tagged row.
--
-- Bulgaria runs on EUR since 2026-01-01 and every adapter now scrapes EUR, so
-- the recorder should faithfully persist the caller's currency on BOTH insert
-- AND update. This makes a same-day re-record (the "Обнови" button, a retried
-- cron) self-correct the tag instead of preserving a stale one.
--
-- Idempotent: create-or-replace. Re-running is safe.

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
    coalesce(r->>'currency', 'EUR'),
    r->>'url',
    nullif(r->>'match_confidence','')::numeric,
    r->>'raw_name',
    nullif(r->>'raw_volume_ml','')::integer
  from jsonb_array_elements(p_rows) r
  on conflict (product_id, shop_id, scrape_date) do update set
    price            = excluded.price,
    currency         = excluded.currency,   -- <-- the fix: never keep a stale tag
    url              = excluded.url,
    match_confidence = excluded.match_confidence,
    raw_name         = excluded.raw_name,
    raw_volume_ml    = excluded.raw_volume_ml,
    observed_at      = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.competitor_prices_record(jsonb) from public;
grant execute on function public.competitor_prices_record(jsonb) to anon, authenticated;
