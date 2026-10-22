-- DrinkBring Control: "Ноков и Син" (nokovandson.com) back on the competitor
-- roster (2026-10-22).
--
-- Frina (~30 Sep): "върнете Ноков и Син в агента за цени — имат промени и е
-- важно да ги следим".
--
-- db/053 retired them (active=false) because the price recorded/seen for them
-- was the wholesale CARTON rate ("Цена за 1 бр. на едро: N бр. в Кашон" — a
-- per-bottle figure that only applies when the whole carton is bought, and the
-- figure their product pages headline as the price), not what one bottle
-- costs. The adapter (src/lib/scrape/nokov.mjs) now reads the retail
-- single-bottle price structurally from the shop's own cart button
-- (data-single-price on pack-priced items, data-price otherwise), refuses the
-- carton rate, and keeps the carton details in competitor_products_raw.raw for
-- auditing. Both scrape rosters (cron-orchestrator.ts, scripts/scrape-
-- competitors.mjs) include nokov again.
--
-- The read layer (src/lib/competitors.ts) drops offers from active=false shops,
-- so until this runs, freshly-scraped Nokov rows are stored but hidden. Old
-- pre-retirement rows do not come back: the matcher only re-records raw rows
-- scraped in the last 8 days and the latest view is a 7-day window.
--
-- Apply by hand in the Supabase SQL editor. Idempotent: safe to re-run.

update public.competitor_shops
   set active = true,
       domain = 'nokovandson.com'
 where id = 'nokov'
   and (active is distinct from true or domain is distinct from 'nokovandson.com');
