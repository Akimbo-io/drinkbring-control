---
name: add-competitor-shop
description: Use when the user wants to add a new competitor shop to the price monitoring, switch an existing competitor off or back on, or fix a competitor whose prices look wrong or stopped updating ("добави магазин", "следи и ...", "махни конкурент", "спри да следиш", "върни ... в агента за цени", "цените на ... са грешни").
---

# Add, switch off or fix a competitor shop

How it works: the daily `sync-all` cron runs every adapter listed in `ADAPTERS` in
`src/lib/cron-orchestrator.ts`, stores raw rows in `competitor_products_raw`, then the matcher
(`src/lib/scrape/matcher.mjs`) links them to our products. `/competitors` reads them through
`src/lib/competitors.ts`, which hides shops with `active = false` in the `competitor_shops` table.
Prices are only ever suggested; nothing here may change a price in the shop.

## A. Add a new shop

1. **Check it is not there already**
   ```bash
   grep -rn "<domain-without-www>" src/lib/scrape db
   ```
2. **Look at the shop (read-only).** Open a category page with a plain fetch:
   ```bash
   curl -sL -A "Mozilla/5.0" "https://<domain>/" | head -c 2000
   ```
   - A Cloudflare challenge / HTTP 403 = the cron cannot scrape it (same as `meik98`). Stop and tell the
     user in Bulgarian that this shop needs a developer (a browser-based job), do not build an adapter.
   - Find the platform and copy the closest existing adapter in `src/lib/scrape/`:
     CloudCart → `whiskystore.mjs`; WooCommerce → `avanti.mjs` (Store API JSON) or `drinkstrade.mjs` (HTML);
     OpenCart → `didico.mjs`; Magento → `sid-shop.mjs`; Drupal → `whiskeybrands.mjs`; custom HTML → `partydrinks.mjs` or `nokov.mjs`.
3. **Write `src/lib/scrape/<id>.mjs`** (`<id>` = short lowercase slug, e.g. `vinoteka`). It must export
   `id`, `domain`, `paceMs` (1500 is polite) and `async function* listProducts()` yielding rows shaped like
   `didico.mjs`: `{ shop_id: id, url, name, price, currency: "EUR", volume_ml, abv, brand, category, image, raw }`.
   Use the helpers in `src/lib/scrape/common.mjs` (`fetchHtml`, `parsePriceEur`, `parseVolumeMl`, `parseAbv`, `log`).
   - `price` must be what ONE bottle costs a normal shopper today, in EUR. Never a wholesale/carton price
     (that is why "Ноков и Син" was retired in `db/053` and fixed in `db/058`).
   - Keep the category list focused on drinks we sell; stop paging when a page is empty or repeats.
4. **Register it in both lists**
   - `src/lib/cron-orchestrator.ts`: `import * as <id> from "@/lib/scrape/<id>.mjs";` and add `<id> as unknown as Adapter` to `ADAPTERS`.
   - `scripts/scrape/<id>.mjs`: one line, `export * from "../../src/lib/scrape/<id>.mjs";`
   - `scripts/scrape-competitors.mjs`: `import * as <id> from "./scrape/<id>.mjs";` and add it to `ADAPTERS`.
5. **Database row (new SQL file).** Create `db/0NN_competitor_<id>.sql` (next free number):
   ```sql
   -- DrinkBring Control: add competitor <Name> (<domain>). Apply by hand in the Supabase SQL editor. Idempotent.
   insert into public.competitor_shops (id, name, domain, url, active)
   values ('<id>', '<Name>', '<domain>', 'https://<domain>', true)
   on conflict (id) do update set name = excluded.name, domain = excluded.domain, url = excluded.url, active = true;
   ```
   The row MUST exist before the adapter runs (foreign key), so it must be run before the merge.
6. **Check without writing anything** (reads the competitor's site only, no database, no shop):
   ```bash
   npx tsx -e '(async () => { const m = await import("./src/lib/scrape/<id>.mjs"); let n = 0; for await (const r of m.listProducts()) { console.log(r.price, r.currency, r.volume_ml, r.name, r.url); if (++n >= 15) break; } })()'
   ```
   Open 3 of the printed URLs and compare name, volume and price with the website. Also time a full run
   (remove the `break`): it has to finish well inside ~3 minutes, because all shops share a 200-second budget.
   Do NOT run `scripts/scrape-competitors.mjs` (it writes to the database) unless the user agrees.
7. **Tests + release:** `node --test scripts/_*.test.mjs`, then the `safe-release` skill. In the Bulgarian
   summary say clearly: "преди пускане някой трябва да пусне файла db/0NN_... в Supabase". After the next
   daily run the shop appears in "Следени магазини" on `/competitors`.

## B. Switch a shop off (never delete it)

Deleting a `competitor_shops` row cascades and wipes all its price history. Instead:
- New `db/0NN_competitor_<id>_off.sql`: `update public.competitor_shops set active = false where id = '<id>' and active is distinct from false;`
  This hides its offers right after the SQL is run (no deploy needed for the hiding).
- Optional, to stop the scraping too: remove it from both `ADAPTERS` lists (keep the adapter file).

## C. Switch a shop back on / fix wrong prices

- Back on: copy the pattern of `db/058_competitor_nokov_back.sql` and make sure the adapter is in both `ADAPTERS` lists.
- Wrong prices: run the check in step 6 against the adapter, compare with the website, fix the selector or
  price parsing in `src/lib/scrape/<id>.mjs`. Wrong *matches* (right price, wrong product) are handled by
  the matcher and by the "Грешно съвпадение" button in `/competitors` (`src/components/competitors/dismiss-dialog.tsx`); tuning `matcher.mjs` or
  `brand-aliases.mjs` needs care, run `node --test scripts/_competitor-tokens.test.mjs` after.
