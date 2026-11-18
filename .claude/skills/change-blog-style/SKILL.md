---
name: change-blog-style
description: Use when the user wants to change how the SEO blog articles are written or what they are about - tone of voice, length, banned phrases, structure, seasonal themes, topic list, which product types are featured, how often articles go out ("блогът да е по-кратък", "по-разговорен тон", "пиши за ...", "нови теми за блога", "по-често/по-рядко статии", "не използвай думата ...").
---

# Change the blog's style, topics or rhythm

Pipeline: brief → shortlist of real in-stock products → Claude writes JSON → code renders the article
with real product cards → Bulgarian proofread → draft in `/blog` → a human publishes (live mode only).
The model never writes product names or prices; code inserts them from the catalog. Keep it that way.

## Where each thing lives (all in `src/lib/`)

| Change | File and symbol |
|---|---|
| Voice / who we are | `PRODUCT_CONTEXT` in `blog-standard.ts` |
| Writing rules (headings, FAQ, length, keyword use, dashes) | `buildSystemPrompt()` in `blog-standard.ts` |
| Words and phrases to avoid | `BANNED_PHRASES` in `blog-standard.ts` |
| Article types and word counts (recipe, roundup, guide) | `POST_TYPES` in `blog-standard.ts` |
| Seasonal themes per season | `SEASONS` + `seasonFor()` in `blog-standard.ts` |
| Topic list used by the auto-draft and the one-click briefs | `SEED_CALENDAR` in `blog-standard.ts` |
| Topic clusters / product type groups | `CLUSTERS`, `TYPE_GROUPS` in `blog-standard.ts` |
| Spelling check before publish | `blog-proofread.ts` |
| How many articles per week the "График" panel aims for | `CADENCE_CONFIG` in `blog-cadence.ts` |
| Autonomous mode spacing / pile-up limit | `AUTONOMOUS_CONFIG` in `blog-autonomous.ts` |
| Which weekdays the auto-draft runs | NOT code: pg_cron in Supabase (see `db/043_blog_autodraft_twice_weekly.sql`); a change = new `db/0NN_*.sql` with `cron.alter_job`, run by hand |

The editorial background is `docs/blog/BLOG-STANDARD.md`; if you change a rule, update that doc too.

## Steps

1. Make the change in the file above. Rules that must stay:
   - the JSON answer format in `buildSystemPrompt()` (field names, `blocks` types): `blog-generate.ts`
     parses it, renaming a field breaks every article;
   - "use only IDs from the list", "never invent stats, prices, awards", the `[ДАННИ: …]` placeholder rule;
   - no long dashes (—), Bulgarian typographic quotes „…" inside JSON values.
2. Print the new prompt to read it as a whole (no AI call, no cost):
   ```bash
   npx tsx -e '(async () => { const s = await import("./src/lib/blog-standard"); console.log(s.buildSystemPrompt("guide")); })()'
   ```
3. Tests and build: `npx tsx --test scripts/_blog-text.test.mts`, then `pnpm build`.
4. Optional real sample (costs one Claude call plus a cover image): run `pnpm dev` with `LIVE_MODE_LOCKED=true`
   in `.env.local`, open `/blog`, press "Нова статия", read the draft. Ask the user before doing this.
   The draft lands in the SAME database as the live dashboard. If "Автономен режим" is on in `/blog` and the
   dashboard is in live mode, the daily cron may publish a clean draft by itself, so ask the user first and
   do not leave a test draft behind in that case. Never publish it yourself.
5. Release with the `safe-release` skill. In the Bulgarian summary say that already published articles do not
   change, only new drafts follow the new style, and publishing still needs a human click in live mode.
