# Catalog review: category-led titles, house-style subheadings, cleaner modal

**Date:** 2026-07-18
**Branch:** `feat/catalog-review-title-subheading`
**Origin:** Frina asked why a product's subheading "doesn't look like we want it
to"; Nikola added that the category word belongs in the title, and that the
review modal is cluttered (and the "Симулирай" button is a mystery).

## Problem

When the review modal regenerates a product's storefront copy it produces a
**worse subheading than the human-written one already on the shop**. For
`2nite Blood Orange` (CloudCart #5371):

| | value |
|---|---|
| Live shop subheading (good) | `Тунайт Блъд Ориндж 1 л 40%` |
| AI-generated (shown in modal) | `Водка 2найт Блъд Ориндж` |

The AI version (a) bolted on `Водка`, (b) transliterated letter-by-letter
(`2найт`) instead of reading it as a word (`Тунайт`), and (c) dropped `1 л 40%`
— the volume + ABV, which is the most consistent part of the whole convention.

## Data (500 live products, sampled across every category)

- The **only** reliable rule in a subheading is `Cyrillic name + volume + ABV`.
- Leading category word is **inconsistent**: subheadings start with it 35% of
  the time, titles 22%. It is a convention applied by hand, not a rule.
- The product's own siblings confirm the house reading: `2nite Blue Mint →
  Тунайт Блу Минт 1 л 40 %`.

## Decisions (confirmed with Nikola)

1. **Category word goes in BOTH** the title and the subheading.
   - Title: `2nite Blood Orange` → `Водка 2nite Blood Orange`
   - Subheading: `Тунайт Блъд Ориндж 1 л 40%` → `Водка Тунайт Блъд Ориндж 1 л 40%`
2. **Clean up the modal** (Nikola: "just clean it up, your call"). Mockup
   approved: https://claude.ai/code/artifact/3ef335f1-92d7-4e07-b660-e9e9cd6d4e81
3. **Remove the "Симулирай" button** — a vestige of training mode; nobody uses
   it in a live review. Footer becomes `Откажи` + `Одобри и следващ`.

## Design

### The category word — reuse, don't reinvent
`src/lib/category-map.ts` already derives the Bulgarian type word from a
CloudCart category name (`categoryNamePrefix`) and prepends it to a Latin
product name (`applyCategoryNamePrefix`, which correctly no-ops on
Cyrillic-leading names). The upload flow already uses it. The review flow will
too.

### Part 1 — Subheading: reuse the house line, guarantee the prefix
The shop's existing subheading is the gold source. On review we prefill the
editable subheading with the **existing shop subheading, guaranteed to lead
with the category word** (prepend when missing). No regeneration, so the good
transliteration and `1 л 40%` are preserved. Only when a product has no shop
subheading do we fall back to the stored AI one (also prefixed). A small
`applySubheadingCategoryPrefix` helper is added next to `applyCategoryNamePrefix`
— same word source, but it always prepends (the subheading is Cyrillic by
construction, so the Latin no-op must not apply). The generation prompt gets a
one-line transliteration nudge (`2nite → Тунайт, not 2найт`) for the
no-existing-subheading case.

### Part 2 — Title: category word in front
A new editable **Заглавие** field, prefilled with
`applyCategoryNamePrefix(liveName, category)`. On approve the commit PATCHes the
CloudCart product `name` too — but only when it changed. This alters the shown
title, **not** `url_handle`, so links and SEO stay put. Operator reviews and can
edit every time.

### Part 3 — Modal cleanup
Collapse the three stacked bands (progress strip, full-width mode banner,
two-column current/new split) into: one compact header (`1 / 50` counter + a
hairline progress rail + a small `На живо` chip), a slim mode note, then a single
editing column of the three fields (**Заглавие · Подзаглавие · Описание**), each
showing its current shop value as a quiet "сега:" line. The old heavy "current"
column becomes a collapsible under the description. Remove the Симулирай button.

## File-by-file

- `src/lib/category-map.ts` — add `applySubheadingCategoryPrefix(subheading,
  categoryName, productName)`.
- `src/lib/ai-enrichment.ts` — one-line transliteration nudge in the subheading
  rules (no structural change).
- `src/app/api/cloudcart/push/preview/route.ts` — select `category` from
  products; return `shop_name_live`, `recommended_title`,
  `recommended_subheading` (existing-subheading-first, prefixed), `category_word`.
- `src/lib/cloudcart.ts` — `patchProductDescription` accepts an optional `name`
  in opts and includes it in the PATCH attributes.
- `src/app/api/cloudcart/push/commit/route.ts` — accept optional `title`;
  sanitize; PATCH `name` only when it differs from the current live name; log it.
- `src/components/catalog/push-modal.tsx` — new title field + state; prefer the
  recommended (prefixed) subheading; single-column cleaned layout with
  collapsible current-description; remove the Симулирай button and its dry-run
  call. Send `title` on commit.

## Edge cases

- Category with no clear type word (Порто и Шери, Други, cigars) → no prefix;
  fields fall back to the raw name/subheading, operator can type the word.
- Title/subheading already leading with the word → no double prefix (guarded).
- No live subheading and no AI subheading → subheading field left blank.
- Backend `dry_run` path stays (still used when live mode is off / training) —
  only the UI button is removed.
- `patchProductDescription`'s new `name` is optional → the bulk selection-bar
  path is unaffected.

## Verification

- `tsc --noEmit`, `eslint` clean.
- Local: forge the auth cookie, open the review modal for #5371, confirm the
  title/subheading prefills (`Водка 2nite Blood Orange` / `Водка Тунайт Блъд
  Ориндж 1 л 40%`) and the collapsible current text.
- Dry sanity on `applySubheadingCategoryPrefix` / `applyCategoryNamePrefix`
  against a spread of real categories (vodka, whisky, wine, prefix-less).
- No live PATCH during dev unless explicitly testing one known product.
