---
paths:
  - "src/lib/scrape/**"
  - "scripts/scrape/**"
  - "scripts/competitor-home.mjs"
  - "src/lib/competitors.ts"
  - "src/lib/cron-orchestrator.ts"
  - "src/components/competitors/**"
  - "src/app/api/competitors/**"
---

# Competitor price traps

- **Competitor shop on/off** is the `active` column of the `competitor_shops` table (no UI). `active=false`
  hides that shop's offers immediately (`src/lib/competitors.ts`), but the cron still scrapes every adapter
  listed in `ADAPTERS` in `src/lib/cron-orchestrator.ts`. A new shop needs its `competitor_shops` row
  **before** its adapter runs (foreign key). Cloudflare-protected shops (e.g. meik98) cannot be scraped by the cron; a shop that only refuses
  datacenter IPs (whiskystore) can be added to `SHOPS` in `scripts/competitor-home.mjs` (see jobs.md).
- **Two scraper folders**: production uses `src/lib/scrape/`. `scripts/scrape/` is for the CLI; some files there
  are re-export shells, others are older full copies (e.g. `nokov.mjs` differs). Edit `src/lib/scrape/` and keep
  `scripts/scrape-competitors.mjs`'s `ADAPTERS` list in step with the cron's.
- **"Меди Трейд" (`meditredi`)** is a reference price imported monthly from a file
  (`scripts/import-meditredi-offer.mjs`), not a scraper; it is shown first and excluded from market stats. The list
  disappears from the screen 40 days after its import plus a week, so load the new one every month.
