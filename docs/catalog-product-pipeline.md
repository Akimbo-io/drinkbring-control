# Catalog product pipeline — the standard way we generate a product

This is the consistent, repeatable method for turning a supplier row (or a manual
add) into a finished DrinkBring product: **three image slides + polished copy**,
with duplicate detection that can't be fooled by spelling. It is wired into the
live app so every new product goes through the same steps automatically, and the
same method can be re-run in bulk over a saved review batch.

Established on branch `fix/real-brand-logos` for the „Нови продукти · 190" batch
(`2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c`).

---

## 1. The three image slides (house style)

Every product gets exactly three slides, in this order. Slide 1 is the hero.

| # | Slide | What it is | Built by | House-style knobs |
|---|-------|------------|----------|-------------------|
| 1 | **СТУДИО** | The real bottle, clean, on a white studio plate with a short contact mirror + soft contact shadow so clear glass doesn't dissolve into the background | **Live path:** `generateProductImages` → `composeStudioNoKey` (`src/lib/studio-nokey.ts`) first — keeps clear glass, adds the contact shadow; its base line comes from `detectBaseLine` (`src/lib/studio-base.ts`), which strips a baked-in reflection or shadow puddle from the source so the bottle stands on its real bottom (test: `npx tsx --test scripts/_studio-base.test.mts`, local render: `scripts/_render-nokey.mts`); falls back to `composeCleanStudio` (`catalog-images.ts`) then an AI render. Both self-reject non-white sources via the same corner guard. | `CATALOG_STUDIO_MAXW`/`_TOP`/`_BASE` (tall-bottle geometry), `CATALOG_STUDIO_WIDE_FROM`/`_FULL` (aspect range where sets blend to the wide layout, default 0.58 to 0.85), `CATALOG_STUDIO_WIDE_MAXW`/`_TOP`/`_BASE`/`_SETTLE` (wide geometry), `CATALOG_STUDIO_MAX_PX`/`_MIN_PX` (output canvas, 1254 to 2000), `CATALOG_STUDIO_SHADOW` (contact shadow, default ON), `CATALOG_STUDIO_BADGE_DODGE` / `CATALOG_SCENE_BADGE_DODGE` (default OFF: badge pinned) |
| 2 | **МАРКА** | The brand logo on an **always-white** plate, composed per product (`catalog/<id>-brand.png`). Order in `generateBrandSlide`: (0) the logo the team uploaded for the brand („Качи лого на марката", stored once per brand at `brand-logos/<brand-slug>.png`, matched by `pickUploadedLogoFile` in `src/lib/brand-logo-key.ts`), (1) Brandfetch (only with `BRANDFETCH_CLIENT_ID`) / image search, vision-gated, (2) AI lift of the mark off the label, (3) the typed name card | `composeBrandSlide` (real or uploaded logo), `generateImageFromRef` (tier-2 label-lift), `composeBrandNameSlide` (typed card) | Scraped logos on a coloured card are refused → fall to AI lift; an uploaded one is drawn as-is. A light logo on transparent is always refused (invisible on white). When the slide is the typed card the review panel asks for the real logo. Test: `npx tsx --test scripts/_brand-logo-upload.test.mts` |
| 3 | **СЦЕНА** | A lifestyle pour shot — the bottle slightly right of centre, a poured glass of its serve to the left, ambiance chosen by category. DrinkBring badge bottom-right, same as the other slides (client rule, Oct 2026) | `submitCatalogScene` + `pollCatalogScene` with `buildScenePrompt` (`catalog-images.ts`); category ambiance from the `SCENES` map, uncovered categories → `DEFAULT_SCENE` | Composition „E" (intimate pour close-up). Rendered async on kie.ai (review screen submits, then polls every ~5 s, 8 min ceiling: `src/lib/scene-poll.ts`). `pollCatalogScene` stamps the badge like the sync path |

**Wide products and the logo (Frina, Oct 2026).** Layout is shared by both studio
composers in `src/lib/studio-layout.ts` (test: `npx tsx --test scripts/_studio-layout.test.mts`):
- The trimmed subject's aspect ratio (w/h) decides the layout. Tall bottles (below
  ~0.58) keep the old guides exactly; gift sets, boxes and bottle + glasses (from ~0.85)
  fill the frame (up to 92% wide, 6% to 87% tall); in between blends smoothly.
- The DrinkBring badge is always the same size in the same bottom-right place, also
  when a set reaches under it. Corner dodging is off on every slide (env opt-in only).
- Every studio slide, sets included, gets the same soft fading contact shadow plus the
  short mirror, whichever composer drew it.
- Quality: the canvas grows with the source (1254 to 2000px) instead of squeezing every
  bottle to ~800px, and all resampling (product, mirror, badge) uses the high-quality
  filter (`@napi-rs/canvas` defaults to "low").

**Why these choices:** the studio slide is the trustworthy product truth; the brand
slide is the recognisable label; the scene is the aspirational lifestyle. The scene
always renders off the **clean studio bottle as its reference**, so labels stay
faithful (no invented text).

## 2. The copy (generate, then polish)

1. **Generate** — `generateAiDescription` (`src/lib/ai-enrichment.ts`, claude-sonnet)
   returns `{ description, subheading, seoDescription }` in one call. The system
   prompt is sommelier voice, no emoji, no em dashes, and has an „ЕЗИК И ПРАВОПИС"
   section that forbids Russian/English calques (e.g. „рум", „виски") and watches
   Bulgarian gender agreement.
2. **Polish** — the description is then run through `polishProductCopy`
   (`src/lib/copy-polish.ts`), a light pass over the existing copy that:
   - **Proofreads Bulgarian** (LLM, fixes only language, never facts/tone) plus a
     deterministic glossary safety-net („рум"→„ром", „виски"→„уиски").
   - Appends a **call-to-action**, rotated across price-hook templates by a hash of
     the Код so 190 pages aren't duplicate content. **Gender-safe** (no „го/я").
   - Appends a **source note**: „Информацията за продукта е взета от официалния
     сайт на &lt;brand&gt;."
   - Idempotent: strips a prior CTA/source before re-appending.

Both live call sites (`/api/catalog/enrich` and `/api/catalog/approve-product`)
pass `sku` so the CTA variant is stable per product.

## 3. Duplicate detection — Код first, always

`findCatalogDuplicates(rows, variantIndex)` (`src/lib/catalog-dedup.ts`):

1. **Exact Код (SKU) match** against the live CloudCart variant index
   (`getVariantIndexBySku`) — the authoritative, language-proof key. This is what a
   name-only match missed: „АРДБЕГ УИЙ БИЙСТИ" scored 0 against „Ardbeg Wee Beastie"
   even though Код 23484 matched perfectly.
2. **Strict name rules** (`src/lib/catalog-dedup-rules.ts`, since 28 Oct 2026) for
   rows whose Код the shop doesn't carry. Many live products have NO Код on their
   variant („Коняк Hennessy XO 700ml"), so this is what keeps them out of „Нови
   продукти". Names are compared on a spelling skeleton (Cyrillic transliterated,
   Хенеси = Hennessy), and a row is `same` only when brand + line + age + size
   (+ XO/VSOP, vintage, colour, drink type, gift set) all agree; a near miss is
   `possible` („Възможен дубликат"); a hard conflict (other size/age/grade) is no
   match. The old competitor matcher is no longer used here.

The upload route (`/api/catalog/upload-sheet`) fetches the variant index **before**
dedup and passes it in; names come from the Supabase mirror (keyed by
`cloudcart_id`). „Провери за дубликати" on the review screen
(`/api/catalog/dedup-check`, read-only) re-runs both steps against the live shop
for rows already in a review. Код is on the **variant** (`variant.sku` → `item_id`
→ product), never the unreliable mirror `products.sku`.

On the review screen the reviewer can override per row or in bulk („Маркирай като
дубликат" / „Не е дубликат", `ReviewRow.dedupMark`) and hide rows („Премахни",
`ReviewRow.hidden`, undo + „Скрити" list). Both are flags in the batch JSON:
nothing is deleted and the shop is never touched.

---

## Re-running the method in bulk (over a saved review batch)

For a batch already saved via „Запази за Фрина", these scripts apply the same
method without re-uploading. All are read-your-writes safe (a debounced
merge-writer re-reads the fresh batch and only sets the slot it owns, never
clobbering Frina's edits).

| Goal | Script |
|------|--------|
| Generate + live-apply СЦЕНА for every row | `scripts/_r2-scene-run.mts` (worker pool, resumable `urls.json`) then `_r2-scene-apply-final.mts` |
| Proofread + CTA + source over every description | `scripts/_r3-copy-run.mts` (resumable; `CTA_ONLY=1` re-appends CTA/source with proofread off) |
| Audit a batch (new vs already-in-shop, internal dupes) | `scripts/_r3-batch-audit.mts` → `.out/batch-audit.{md,json}` |
| Shop-wide near-duplicate audit (fuzzy) | `scripts/_dupe-audit-fuzzy.mts` |

**Environment gotchas:** long background jobs get killed in this env — run
resumable foreground `timeout 480` chunks. kie throughput ≈ 15–18 renders per
8-minute chunk regardless of client concurrency. Validate JSON key counts with a
real `JSON.parse`, not `grep -c`.

## 4. Search tags (site search)

Every product gets CloudCart search tags (the storefront `/tags/<slug>` links),
generated deterministically by `generateProductTags` (`src/lib/product-tags.ts`,
no AI): brand Latin + curated Cyrillic spelling (from `brand-aliases.mjs`), type
BG + EN, category + its English pair („руска водка" / „russian vodka"), region,
age, notable variants (cask strength, XO, gift box…), volume („700ml", „0.7л").
Lowercase, deduped, max 15 generated.

- **Create:** `/api/catalog/approve-product` sets them right after the product is
  created (fail-soft warn).
- **Update by Код:** merged into the product's current tags; skipped with a warn
  if the current tags can't be read. Manual tags are never removed.
- **Backfill all products:** `scripts/backfill-product-tags.mts` (dry-run by
  default, `--apply` to write, verifies the first writes and aborts if they
  didn't stick). Test: `npx tsx --test scripts/_product-tags.test.mts`.

NB: CloudCart's public v2 docs don't document product tags. We write
`attributes.tags` (string array, full merged list) and read existing tags from
the API attribute or, failing that, the public product page. Confirm on the
first live run (`TAGS_ATTRIBUTE` in `src/lib/cloudcart.ts`).
