-- DrinkBring Control: freshness window for competitor_prices_latest.
--
-- The old view took DISTINCT ON (product, shop) over ALL history — a pair
-- the matcher stops re-recording (bad match fixed, product delisted) stayed
-- "latest" forever and kept polluting the dashboard. Now a pair must have
-- been observed within 7 days of the table's newest scrape_date (anchored
-- to the data, not current_date, so a paused cron doesn't blank the page).

create or replace view public.competitor_prices_latest as
select distinct on (product_id, shop_id)
  product_id,
  shop_id,
  scrape_date,
  price,
  currency,
  url,
  match_confidence
from public.competitor_prices
where scrape_date >= (
  select max(scrape_date) from public.competitor_prices
) - interval '7 days'
order by product_id, shop_id, scrape_date desc;
