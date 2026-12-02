---
name: add-digest-topic
description: Use when the user wants the daily news digest to cover a new subject or source, drop a subject, add or rename a digest section, or change what counts as important news ("добави тема в дайджеста", "следи и новини за ...", "добави сайт/източник", "махни политиката от брифинга", "нова рубрика").
---

# Add or change a digest topic or source

Pipeline (`src/lib/news-digest.ts`): fetch RSS feeds (`src/lib/news.ts`) → drop old/already shown links →
one Claude call picks 3-8 items, writes Bulgarian title + summary + category → saves today's row in
`news_digests`. Shown on `/digest` and the Pulse card. It runs daily at 05:00 UTC (08:00 Sofia) via pg_cron,
or on demand with "Генерирай сега" on `/digest` (one Claude call; re-running replaces today's digest).
It is not emailed.

## Where each thing lives

| Change | File and symbol |
|---|---|
| A new news source | `FEEDS` in `src/lib/news.ts`: `{ id, name, url, lang: "bg" \| "en" }` |
| What counts as relevant / not relevant | `SYSTEM_PROMPT` in `src/lib/news-digest.ts` (the "Релевантно е: ... НЕрелевантно е: ..." sentence) |
| Sections on the page | `DIGEST_CATEGORIES` in `src/lib/news-digest.ts` AND `CATEGORY_ICON` in `src/app/(dashboard)/digest/page.tsx` |
| How many headlines are scanned | `MAX_SCANNED_ITEMS` (72) in `src/lib/news-digest.ts` |

## Steps

1. **New source**: find its RSS/Atom feed (often `/feed/` or `/rss/`). If the site has none or blocks bots
   (Cloudflare), use the Google News RSS proxy pattern already used for `regal` and `justdrinks`:
   `https://news.google.com/rss/search?q=site:<domain>&hl=bg&gl=BG&ceid=BG:bg` (use `hl=en-US&gl=US&ceid=US:en`
   for English sites). A topic without a single site works the same way with a search query, like the
   `platforms` feed (`q=(word1+OR+word2)+when:7d`). Add the entry to `FEEDS` with a new unique `id`.
2. **New subject without a new source**: add it to the "Релевантно е" list in `SYSTEM_PROMPT`
   (or to "НЕрелевантно е" to drop a subject). Keep the JSON answer format at the end of the prompt unchanged.
3. **New section**: add the Bulgarian name to `DIGEST_CATEGORIES` and an icon for it in `CATEGORY_ICON`
   (icon names are the keys in `src/components/ui/icons.tsx`, e.g. `wine`, `globe`, `tag`, `trendUp`).
   Old digests keep their old categories; that is fine.
4. **Check the feeds (read-only, no AI, no database)**:
   ```bash
   npx tsx -e '(async () => { const n = await import("./src/lib/news"); const r = await n.fetchAllFeeds(); console.log(r.results.map((x) => JSON.stringify(x)).join("\n")); })()'
   ```
   The new feed should show `"fetched"` above 0 and no `error`. Some feeds answer 403 from one network and
   work from another; if the new one fails here, try the Google News proxy instead.
5. `pnpm build`, then release with the `safe-release` skill. In the Bulgarian summary say the change shows from
   the next morning's digest, or right away after pressing "Генерирай сега" on `/digest` (one AI call).
