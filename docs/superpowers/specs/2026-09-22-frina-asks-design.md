# Frina's asks (2026-09-11 message + 2026-09-2x answers) — design

Status: approved in chat by the operator on 2026-09-22 ("go ahead"). Work branch
`frina-asks` off `origin/main` @ `dbf1fc6`. Nothing is pushed; the operator decides
how it reaches Nikola.

Live-shop changes are listed at the bottom with their undo path, because the
engagement guardrail (no client-facing writes without the operator) applies.

## What was measured before designing

| Fact | Evidence |
|---|---|
| Raw `<strong>` text in every live article | All 6 published rows: 9–16 escaped `&lt;strong&gt;` each. Cause: `renderArticle` wraps `qa.a` and `snippet_answer` in `esc()` — the model writes inline bold there. |
| Same spelling slips repeat | лЕтно/лЯтно (the summer word), наряжи, яйчени, свинско врат, пресаляват, изключително напитка — the blog has no proofreading pass; product copy has one (`copy-polish.ts`). |
| Placeholder leaked | "(Данни: година на основаване)" in post 3 — the guard only matched `[ДАННИ:`. |
| Price in leva | "до 50 лева" FAQ heading in post 3 — Bulgaria is on the euro since 2026-01-01. |
| Edit locked after publish | `editable = status !== "published"` in `article-card.tsx`; PATCH route `.neq("status","published")`; revise refuses published. The shop's API does support `PATCH /posts/{id}` with `content` (`developers.cloudcart.com/2.0/blog-posts-update`). |
| Dashes | Live articles: 0 em dashes, 3–10 en dashes each (some spaced); autonomous drafts: up to 36 em dashes. Blog runs no dash cleanup at all. Frina wants " - ". |
| Logo instead of photo | 40 newest products: 4 never opened in admin since upload (`date_modified == date_added`) → storefront primary `<img data-gallery-id="#img">` empty → logo. 33 opened+saved in admin → photo. `image_id` is set on all of them via the API. |
| Product tags | Not in the v2 API: absent from `products-update` docs, `fields[products]=tags` returns nothing, `filter[tag]`/`include=tag` → 400, `/product-tags` → 404. Admin has a "Tags" field ("improves search and presentation"). |
| Content plan exists | `/social/plan` + `content_plans`/`content_plan_slots` (db/055), Monday photo + Thursday video template. |
| Cigars | Files in Downloads (`DrinkBring_Cigars_30.xlsx`, `налични пури.xlsx`, 30 + 50 rows). Branch `feat/cigars-catalog` has 2 cigar commits (d848ed7, 4a2df59) + 19 unrelated ones. |

## Round 1 — blog

1. **Renderer** (`blog-generate.ts`): `snippet_answer` and `faq[].a` go through an inline
   sanitiser (strong/b/em/i/a/br only) instead of `esc()`. `faq[].q`, recipe fields and
   `best_for` are tag-stripped, never escaped-with-tags.
2. **Polish pass** (`src/lib/blog-polish.ts`), run on every generated/revised doc before
   render and on demand for stored docs:
   - `normalizeBlogDashes`: em dash, horizontal bar, spaced en dash → ` - `; en dash between
     digits → `-`. Deterministic.
   - `proofreadDoc`: one Claude call over the doc's text fields (flat `{path: text}` map),
     rules copied from `copy-polish` PROOF_SYSTEM but HTML-preserving. Validation before
     applying: same keys, string values, same count of `<` and `>`, length within ±35%.
     Fail-soft: unchanged doc + warning.
   - `fixBulgarianGlossary` from `copy-polish` on the same fields.
   - Placeholder detection widened to `[ДАННИ:` / `(Данни:` any case (`hasPlaceholder` in
     `blog.ts`, used by renderer warnings, publish gate, PATCH reconciliation).
   - Leva detection: warning when `\d\s*(лева|лв\.?)` appears.
3. **Prompt** (`blog-standard.ts`): dash rule → " - " only; prices only in euro; FAQ answers
   may use `<strong>` only.
4. **Shop update** (`cloudcart.ts` `updateBlogPost`, `blog-publish.ts` `syncPublishedPost`):
   PATCH name / seo_title / seo_description / content. Never url_handle. Gated by
   `isLiveMode()` like publish; logs `blog.update`.
5. **Routes**: PATCH `/api/blog/[id]` allows field edits on published rows (status flips still
   not) and syncs; `revise` allows published and syncs; new POST `/api/blog/[id]/proofread`
   (polish stored doc → rerender → sync), priced as `blog.proofread`.
6. **UI** (`article-card.tsx`): published posts get the SEO card, „Пренапиши с AI" and a new
   „Провери правописа" button; „Регенерирай" and „Изтрий" stay hidden for published. A note
   says edits go to the shop.
7. **One-time repair** (`scripts/blog-repair-published.mts`): for the 6 live posts apply
   Frina's explicit list (minus her two wrong ones: „коригира" and „придават" are correct),
   remove the "(Данни: …)" note, convert „до 50 лева" → „до 25 евро", run the polish pass,
   rerender, sync, then re-read the shop copy and assert 0 escaped tags and 0 listed typos.
   `--dry-run` prints the diff summary first.

## Round 2 — product photo (OUTCOME: fixed by ordering)

Field-level attempts on 8614 all failed (PATCH `image_id` 422 read-only; no-op and real
PATCHes; relationship PATCH 204 no effect; `PATCH /images` 405). The decisive experiment was
three throwaway hidden products: **photo → variant renders the photo; variant → photo (the
old upload order) renders the logo; draft → variant → photo → publish renders the photo.**
The shop locks in the main photo when the first variant is created or a draft is published.
Fix: `approve-product` attaches the photos before creating the variant. Existing broken
products: `PATCH draft:"yes"` then `"no"` (done live for 8614, 8617, 8613, 8610); the
storefront's own page cache (`x-cache: HIT`) delays the visible change.

## Round 3 — new work

- **Calendar**: `monthSlots()` and the plan prompt follow Frina's template (see
  `docs/social/content-plan.md`). No new column: a slot's role (`new_product`, `news`,
  `zodiac_gift`, `bundle_deal`, `cocktail`, `story_video`, `repost`) is recovered from its
  time with `slotTemplate(slot_at)`. Week 4 empty until Frina answers. ⚠️ db/055 (the plan
  tables) is not applied in the live Supabase. Zodiac flavour notes live in `app_settings`
  (`zodiac_notes`), editable, default generic until Aleksandra's list arrives.
- **Cigars**: the two cigar commits were ported by hand (main had moved), the in-store/18+
  note is appended by code, her sheets parse. Upload blocked on: no „Пури" category in the
  shop, no photos in the sheets.
- **Tags**: DONE test — the storefront search (`?query=`) matches words in the long and short
  description. Substitute = a keywords line in the description; wording is Frina's call.
- **Medals / Collalto**: phase 2, not in this branch.

## Round 4 — stock numbers (2026-09-26, from the team's chat of 2026-09-25)

Two complaints, both ours:

1. **Au Vodka (code 22262) „обновен“ but stock still 0.** The update-in-place path
   wrote price + text and never the stock. Fix: `patchVariantQuantity` (PATCH
   `/variants/{id}` `quantity`, verified 200) called from the update path when the
   sheet's count differs from the live variant; `stockUpdated` in the activity log;
   a failed write surfaces as „наличността не се обнови“.
2. **New products listed as ∞.** Every dashboard-created product had `tracking:"no"`
   (the July default, on the belief that untracked was the shop's norm). Counted
   2026-09-26: 2,947 products, 2,937 track stock; the 10 untracked were all ours.
   With tracking off the admin shows ∞ whatever the stored count (the counts were
   there: 1–3 bottles each). Fix: default flipped to tracked (server + drawer
   checkbox, relabelled „Брои наличността“); the nine live ones with a count were
   switched on (table below); 8581 Lorusso (hidden, no count) left for the team.

Not done: Au Vodka's real count is unknown to us — the team re-runs the update (or
types it in admin). The requested 20–30 min recorded walkthrough is Tim's to schedule.

## Live-shop changes made from this branch (keep current)

| When (UTC) | What | Effect | Undo |
|---|---|---|---|
| 2026-09-22 11:4x | Product 8614 (Водка 9 Mile): PATCH `image_id` (refused 422), PATCH `active` and `name` with their current values, PATCH variant 10665 `sku` with its current value, PATCH `/relationships/image` (204) | none visible; storefront unchanged | nothing to undo |
| 2026-09-22 11:51 | Product 8614: `new` toggled yes → restored to no within 5 s | the „Ново" badge could have flashed for 5 s | already restored (`new: "no"`, verified) |
| 2026-09-22 11:5x | Product 8614: PATCH `/images/13647` → 405 | none | nothing to undo |
| 2026-09-22 12:5x | Three hidden throwaway products created (ТЕСТ снимка T1/T2/T3, category 502, price 1.00, qty 0) and deleted within a minute (204 ×3) | none; they were hidden and are gone | nothing to undo |
| 2026-09-22 12:5x–13:0x | Products 8614, 8617, 8613, 8610: `draft` flipped yes → no within 1 s each | re-locks the main photo; each product was a draft for under a second | already back to `draft: "no"`, verified |
| 2026-09-22 12:23–12:34 | PATCH posts 9, 12, 15, 18, 21, 22 (the six live articles): content, name, seo_title, seo_description | the repaired articles are live; shop copies re-read: 0 escaped tags, 0 listed typos, no placeholder, no leva, no long dashes | `npx tsx scripts/blog-repair-published.mts --restore .repair-backups/blog-<id>-2026-09-22T12-23-13-833Z.json` (restores Supabase + the shop's previous copy) |
| 2026-09-26 08:3x | Variant 8933 (Au Vodka, code 22262): PATCH `quantity: 0` with its current value | none (probe that stock is writable → 200) | nothing to undo |
| 2026-09-26 08:43:37–08:43:46 | Products 8610, 8617, 8626, 8628, 8631, 8633, 8634, 8636, 8638: `tracking` no → yes (9 PATCHes, all 200; re-read, all `"yes"`) | the admin's quantity column shows the stored count (1–3 each) instead of ∞, and the shop blocks the sale at 0, like the other 2,937 tracked products. 8581 (Lorusso, `active:"no"`, no count) left untracked | `PATCH /products/{id}` `tracking:"no"` for each of the nine |

Not live: nothing was pushed to GitHub or Vercel; db/055 was not applied; no category was created.
