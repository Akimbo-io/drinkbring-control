---
name: change-product-image-style
description: Use when the user wants to change how the 3 product images look - the DrinkBring logo badge (size, position), the shadow or reflection under the bottle, how big the bottle or gift set sits in the frame, the brand slide, or the lifestyle scene per category ("логото да е по-малко", "махни сянката", "бутилката да е по-голяма", "сцената за джин да е друга", "кутиите да не са толкова малки").
---

# Change the product image style (СТУДИО / МАРКА / СЦЕНА)

Every product gets 3 slides (see `docs/catalog-product-pipeline.md` section 1). The entry point is
`generateProductImages()` in `src/lib/catalog-images.ts`.

Changing the style affects only images generated from now on. Images already in the shop stay until someone
regenerates them product by product (AI cost per product) and approves the upload.

## Where each thing lives

| Change | File and symbol |
|---|---|
| Logo badge size and distance from the edge (all slides) | `BADGE_DIAMETER` (0.268) and `BADGE_GAP` (0.074) in `src/lib/badge.ts`; drawn by `drawBadge()` |
| Logo artwork | `public/brand/drinkbring-logo.png` (replace the file, same name, square PNG with transparency) |
| Badge moving away from busy corners (default OFF, client wants it fixed) | `CATALOG_STUDIO_BADGE_DODGE` / `CATALOG_SCENE_BADGE_DODGE` in `studio-nokey.ts` / `catalog-images.ts` |
| Soft shadow under the product: on/off and strength | `drawContactShadow()` in `src/lib/studio-layout.ts` (the `addColorStop` alpha values; env `CATALOG_STUDIO_SHADOW=0` turns it off) |
| Bottle size/position on the studio slide (tall bottles) | `MAXW` 0.70, `TOP` 0.16, `BASE` 0.80 in `src/lib/studio-nokey.ts` (fallback composer `composeCleanStudio()` in `catalog-images.ts` reads the same env vars) |
| Gift sets, boxes, bottle + glasses filling the frame | `WIDE_FROM`, `WIDE_FULL`, `WIDE_GEOMETRY` in `src/lib/studio-layout.ts` |
| Output size of the studio image | `STUDIO_MAX_PX` / `STUDIO_MIN_PX` in `src/lib/studio-layout.ts` |
| Brand logo slide (МАРКА) | `composeBrandSlide()` / `generateBrandSlide()` in `src/lib/brand-logo.ts` |
| Lifestyle scene per category (СЦЕНА) | `SCENES`, `DEFAULT_SCENE`, `pickScene()`, `buildScenePrompt()` in `src/lib/catalog-images.ts` |
| Social post / ad images (not product slides) | `src/lib/social-offer-image.ts`, `src/lib/social-image.ts` |

## Code default or Vercel setting?

Most numbers are `process.env.X` with a default in code. Change the **default in code** (tracked, reviewed,
released with `safe-release`). Setting an env var in Vercel needs the hosting admin, and an env var set there
overrides the code default: if a code change seems to have no effect live, ask the admin whether that
`CATALOG_*` variable is set in Vercel.

## Steps

1. Make the change in the file above. Keep: the scene must use only the bottle from the reference, never
   invent or translate label text, never add a gift box (client rule in `buildScenePrompt()`); the badge stays
   the same size in the same place on every image unless the user explicitly asks otherwise.
2. Tests (no AI, no network):
   ```bash
   npx tsx --test scripts/_studio-layout.test.mts scripts/_studio-mirror.test.mts scripts/_studio-base.test.mts scripts/_studio-sticker.test.mts scripts/_badge-corner.test.mts scripts/_brand-badge.test.mts scripts/_brand-plate.test.mts scripts/_checkerboard.test.mts
   ```
   `_studio-mirror.test.mts` has 1 known failure on `main` ("the bottle stands on the guides"); anything new is yours.
   If you changed a number on purpose, a test may check the old number: update it and say so.
3. Look at the result (studio slide only, pure code, no AI cost). Save one or two product photos on a white
   background (e.g. from the shop) as local PNGs in a scratch folder outside the repo. **Before editing**
   (step 1), render the current look; after editing, render again and put them side by side:
   ```bash
   npx tsx scripts/_render-nokey.mts <photo.png> <scratch>/before.png   # before the edit
   npx tsx scripts/_render-nokey.mts <photo.png> <scratch>/after.png    # after the edit
   npx tsx scripts/_sbs.mts <scratch>/compare.png <scratch>/before.png <scratch>/after.png
   ```
   Open `compare.png` and check it yourself, then tell the user where it is. Never commit these PNGs.
4. Scene (СЦЕНА) changes can only be seen by generating with kie.ai (costs money per image). Ask the user
   first, then try ONE product locally (`pnpm dev`, `LIVE_MODE_LOCKED=true`, `/catalog/review`).
5. Release with the `safe-release` skill. In the Bulgarian summary attach or describe the before/after and say
   that old product images do not change by themselves.
