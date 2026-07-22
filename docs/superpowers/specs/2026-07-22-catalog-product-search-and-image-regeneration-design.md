# Catalog: reach any product, and regenerate its photos from a picked source

**Date:** 2026-07-22
**Branch:** `feat/catalog-product-search-and-images`
**Origin:** Nikola — "/catalog updating descriptions etc., but we also need the
option to generate new images for the product as well, with a search so they can
search up the product they want, look it over like we do now with Прегледай, and
change the images / description / whatever they want."

## Problem

Two capabilities are missing, and they only make sense together.

**1. You cannot open an arbitrary product.** `/catalog` lists exactly three
queues — `no-desc`, `approve`, `to-push` — all derived from the
`products_pending_push` view. **Rows leave that view the instant they are pushed
live.** So a product that is already on the shop is unreachable from the
dashboard: there is no way to open it, and therefore no way to fix it. The search
box in the table toolbar only filters the ~50 rows already loaded on the page.

**2. Прегледай cannot touch images.** The push modal edits Заглавие,
Подзаглавие and Описание. The product's photo appears only as a read-only 44px
thumbnail in the header.

The image pipeline itself is fully built and works — but it is wired exclusively
to the **create** path:

| Flow | Surface | Text | Images |
|---|---|---|---|
| Sheet upload (new products) | `/catalog/review` → `review-sheet.tsx` | ✅ | ✅ 3 slides via `/api/catalog/generate-images` |
| Прегледай (existing products) | `catalog-table.tsx` → `push-modal.tsx` | ✅ | ❌ nothing |

**3. Related: the source photo is auto-picked, with no human in the loop.**
`findProductSourceImage()` returns the first web image that passes a GPT vision
gate. On 2026-07-21 that gate was silently dead (revoked OpenAI key) and an
aerial photo of a château shipped as a wine's СТУДИО slide. A human picker
removes that entire class of failure — the operator becomes the gate.

## Decisions (confirmed with Nikola)

1. **Both searches.** A product search that opens *any* product in Прегледай,
   AND a photo search inside the panel where the operator picks the source image.
2. **Replace old photos**, do not accumulate. Attach the new slides, then delete
   the previous ones, so a bad photo actually disappears instead of surviving as
   image #2. Safety: delete only after the attach succeeds, and log the old URLs
   to the activity log so a mistake is recoverable by hand.
3. **Images-only commits are allowed.** A live product with no AI description
   must be openable and fixable without being forced to generate copy first.
4. **Same three slides** as the sheet flow — Студио / Сцена / Марка.

## Verified against the live CloudCart API (2026-07-22)

Probed before designing, because the "replace" decision depends entirely on it:

```
GET    /images?filter[parent_id]=5103           → 200, 3 records
GET    /products/5103/images                    → 200, 3 records  (equivalent)
DELETE /images/00000000-0000-…-000000000000     → 404 "Resource images … does not exist"
DELETE /images/999999999                        → 404 (same)
```

`404` rather than `405 Method Not Allowed` proves DELETE is routed on the
`images` resource. Image records carry integer `id`, `parent_id` (the product),
`sort_order` and `active`. `image_id` is a documented PATCHable product
attribute (`docs/cloudcart.md:65`).

## Design

### A. One search box, extended — not a second panel

`/catalog` already carries two search inputs (the competitor lookup panel and the
table toolbar filter). A third would be sprawl. Instead the **existing table
toolbar input** additionally queries the whole catalog, debounced, and renders
matches outside the current stage in a separate labelled group:

```
Търси: макалан
  ┌ В този етап (2) ─────────────────────────┐
  │ Macallan 12 Double Cask     [Прегледай]  │
  └──────────────────────────────────────────┘
  ┌ Други от каталога (5) ───────────────────┐   ← new
  │ Macallan Sherry Oak 18  · качен          │
  │                             [Прегледай]  │
  └──────────────────────────────────────────┘
```

Results in the second group always show, rather than appearing only when the
local filter comes up empty — a fallthrough that reveals itself on zero results
reads as "search is broken" to the operator.

The backend already exists: `GET /api/products/search?q=` (built for the Video
Studio picker) matches name / SKU / brand and bridges cyrillic→latin through the
curated brand-alias map, capped at 12. It needs **one** new field in its
projection: `cloudcart_id`, which `PushModal` requires to open a product.

Clicking Прегледай opens the existing `PushModal` with a single-item queue.

### B. push/preview must stop refusing un-enriched products

```ts
// src/app/api/cloudcart/push/preview/route.ts:57 — today
if (!row.ai_description) {
  return NextResponse.json({ error: "no AI description for this product yet" }, { status: 409 });
}
```

Most already-live products were never AI-enriched, so searching one up and
clicking Прегледай errors out — which defeats the entire feature. The route
returns `ai_description: ""` instead, and the modal treats an empty description
as "leave the shop's text alone".

Consequences in `push-modal.tsx`:

- The Одобри button is currently disabled on `editedText.trim().length === 0`.
  It becomes enabled when **either** text or images are pending.
- `/api/cloudcart/push/commit` skips the description/subheading/title PATCH
  entirely when the text is empty and only images changed.

This is what makes "just fix this bottle's photo" a one-minute job instead of
"first spend a description you did not want".

### C. Photo picker inside Прегледай

A new СНИМКИ section in the panel, below Описание:

```
СНИМКИ
┌─────────────────────────────────────────────┐
│ 🔍 [Macallan 12 Double Cask       ] [Търси] │
│ ┌────┐┌────┐┌────┐┌────┐┌────┐┌────┐        │
│ │ ✓  ││    ││    ││    ││    ││    │        │  ← click to pick the source
│ └────┘└────┘└────┘└────┘└────┘└────┘        │
│ или постави URL: [___________________]      │
│                     [ Генерирай 3 снимки ]  │
└─────────────────────────────────────────────┘
```

The search field is prefilled with the product name. Picking a thumbnail sets it
as `sourceRef`; the paste-a-URL box remains as the always-works escape hatch
(and is the same mechanism `review-sheet.tsx` already uses).

`src/lib/image-search.ts` already has three candidate producers, each returning
`string[]`: `ddgProductCandidates()`, `bingCandidates()`, `serpApiCandidates()`.
`findProductSourceImage()` collapses them to a single auto-pick behind the vision
gate. The picker exports the merged list instead:

- `findProductImageCandidates(query)` — new export, ~15 lines, merges + dedupes
  the three existing producers, caps at ~12. **No vision gate on this path** —
  the operator looking at the grid is the gate.
- `GET /api/catalog/image-candidates?q=` — new route, ~25 lines, auth-gated,
  returns `{ ok, images }`.

**Production caveat.** DuckDuckGo is blocked from Vercel datacenter IPs, so in
production the grid fills from Bing (works, noisier) and SerpAPI (~$0.01 per
search; `SERPAPI_API_KEY` is already set in Vercel prod). Locally DDG works and
is free. The paste-URL box covers the case where all three come back empty.

Generation needs **no new code**: `POST /api/catalog/generate-images` already
accepts `{ product, productId, sourceRef, slides }`, returns the three slides
re-hosted on Supabase Storage, and is metered through the existing credit gate.
The panel calls it exactly as `review-sheet.tsx` does — fast slides
(`clean` + `brand`) first, then `scene` against the same `refUsed`.

### D. Pushing images, replacing the old set

`POST /api/cloudcart/push/commit` grows one optional field, `images: string[]`
(display order: clean → brand → scene). When present it runs, in this order:

1. `GET /images?filter[parent_id]={id}` — snapshot old image ids + srcs
2. `attachProductImages(id, newUrls)` — already implemented
3. **only if `attached === total`** → `DELETE /images/{oldId}` for each old one
4. `PATCH /products/{id}` setting `image_id` to the new studio image
5. Write the old URLs into the activity log (`metadata.replaced_images`)

Step 3's guard is what keeps a partial attach from destroying the only photos a
product has.

**Step 4 is not optional.** `attachProductImages()` always starts `sort_order`
at 1, and its "the first image inserted becomes the main photo" comment was
written for *freshly created* products that had none. On a product that already
holds three images, whether a new insert steals `image_id` is undefined — and if
it does not, deleting the old images leaves the product pointing at a dead main
photo. Setting `image_id` explicitly removes the guess.

Two new functions in `src/lib/cloudcart.ts`, both following the existing
retry/429/fail-soft shape:

- `listProductImages(productId): Promise<{ id: number; src: string }[]>`
- `deleteProductImages(ids: number[]): Promise<{ deleted: number; errors: string[] }>`

`setProductMainImage` is not a new function — `patchProductDescription` already
takes an options bag (it gained `name` in PR #50), so `image_id` joins it there:

```ts
// src/lib/cloudcart.ts:381 — today
opts?: { name?: string; shortDescription?: string; seoDescription?: string }
```

**One trap in reusing it.** `newDescription` is positional and the function
*unconditionally* writes `attributes.description`:

```ts
const attributes: Record<string, string> = { description: newDescription };
```

An images-only push that called it with `""` would **wipe the shop's
description** — the exact opposite of "leave the text alone". So the signature
changes to `newDescription: string | null`, where `null` means "do not touch the
description attribute". Only the one existing call site (`push/commit`) is
affected, and it keeps passing a string.

The whole path sits behind the existing `isLiveMode()` gate, so it is inert in
training mode exactly like the text push.

## Files

| Area | New | Modified | Reused untouched |
|---|---|---|---|
| Product search | — | `api/products/search/route.ts` (+`cloudcart_id`), `catalog-table.tsx` | entire search backend + alias map |
| Un-enriched products | — | `api/cloudcart/push/preview/route.ts` (drop the 409) | — |
| Photo picker | `api/catalog/image-candidates/route.ts` | `lib/image-search.ts` (+1 export) | all three search engines |
| Generate | — | `push-modal.tsx` | **the whole image pipeline** |
| Push images | — | `api/cloudcart/push/commit/route.ts`, `lib/cloudcart.ts` (+2 fns) | `attachProductImages` |

Two new files. Everything else wires existing, working code to a flow that could
not reach it.

**Delete `src/components/catalog/push-panel.tsx`** — dead since `catalog-table.tsx`
took over the Прегледай entry point; nothing imports it. Left in place it would
need every one of these changes a second time.

## Testing

Following this repo's established pattern — assert-based node scripts, no
framework, real AI/CloudCart spend avoided:

1. **`scripts/_image-candidates.test.mts`** (`npx tsx --test`) — unit: the merge
   dedupes across engines, caps at 12, and returns `[]` rather than throwing when
   every engine is blocked.
2. **Image replace, dry** — a script that runs steps 1–4 against a **scratch
   CloudCart product**, asserting: old ids listed, new attached, old gone,
   `image_id` equals the new studio image. Never run against a real product.
3. **`scripts/_e2e-catalog-image-panel.mjs`** (playwright, seeded like
   `_e2e-review-panel.mjs`) — asserts the СНИМКИ section renders, a thumbnail
   click marks a source, and Одобри is enabled with **no** description text.
4. Manual on one real live product before the branch merges, since step 3 of the
   push destroys data.

## Risks

| Risk | Mitigation |
|---|---|
| Partial attach then delete → product with no photos | Delete gated on `attached === total` |
| `image_id` left pointing at a deleted image | Explicit PATCH in step 4 |
| Web image grid empty on Vercel (DDG blocked) | Bing + SerpAPI tiers, paste-URL escape hatch |
| Operator opens a product and pushes empty copy | Text PATCH skipped entirely when the text is empty |
| Images-only push wipes the shop description | `patchProductDescription` takes `null` = "do not touch description" |
| Image search returns a wrong bottle | The operator picks it — this is the fix, not the risk |
| Shared working tree (another session's WIP present) | `git add` explicit paths only; never `git add -A` |
