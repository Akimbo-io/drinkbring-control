-- DrinkBring Control: competitor-shop roster maintenance (2026-06-22)
--
-- Audit of the 12 seeded shops found two with wrong/stale domains (the shops
-- are alive at new domains) and three that are defunct (domains resolve to
-- NXDOMAIN and no live replacement exists). This corrects the live ones and
-- retires the dead ones so they stop showing as permanently "red" in the
-- "Следени магазини" card (which now lists only active shops).
--
--   nokov   nokovsin.com -> nokovandson.com   (live; adapter added)
--   avanti  avanti.bg    -> avanti-bg.com      (live WooCommerce; adapter added)
--   vinbg / alkomag / alkomania : domains dead, no live store -> active=false
--
-- whiskystore keeps whiskystore.bg (now plain-fetchable CloudCart — its adapter
-- was rewritten from the old Cloudflare/Playwright version, which the cron
-- skipped). meik98 stays active but unscraped (Cloudflare-gated; needs a
-- browser-based job, deferred).
--
-- Idempotent: re-running is a no-op once the roster is in this state.

update public.competitor_shops set domain = 'nokovandson.com' where id = 'nokov'  and domain <> 'nokovandson.com';
update public.competitor_shops set domain = 'avanti-bg.com'   where id = 'avanti' and domain <> 'avanti-bg.com';

update public.competitor_shops
   set active = false
 where id in ('vinbg', 'alkomag', 'alkomania')
   and active is distinct from false;
