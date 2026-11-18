# Upload your own source photo → regenerate a product's images

**Date:** 2026-07-29
**Branch:** `fix/real-brand-logos`
**Status:** design approved, spec for review

## Goal

Let the operator (Frina) upload her own bottle photo for a product in the review
panel and have the product's images redraw from it — even if images were already
generated. The uploaded photo becomes the product's **source**, driving the same
pipeline that auto-search feeds today.

## Decisions (locked)

- **Shape:** one button per product — „Качи своя снимка" — that redraws all the
  slides that depend on the bottle photo. Not per-slot.
- **Which slides redraw:** the **clean/studio** shot and the **scene**. The
  **brand-logo slide is left untouched** (it derives from the brand name, not the
  bottle photo — redrawing it would waste an AI credit and could regress a
  hand-picked logo).
- **Hero treatment:** by default the uploaded photo is run through the white-studio
  house style (white background + mirror) so it matches the rest of the shop. A
  tickbox „Използвай точно както е качена" uses the photo exactly as sent for the
  hero (only the scene is then AI-drawn from it).
- **Persistence:** the uploaded photo is saved as the product's source
  (`imageSource`), so a reload or a later re-click reuses it and never silently
  falls back to auto-search.

## Why this is small

The image engine already builds every slide from a single source ref. Two hooks
already exist:

- `resolveKieRef(product, sourceRef, keyBase)` (`src/lib/catalog-images.ts`):
  when handed an own-Storage URL it uses it as-is; otherwise it re-hosts or
  auto-searches. An uploaded photo stored in our public bucket satisfies the
  "own-Storage URL → use as-is" branch, so no engine change is needed for the
  house-style path.
- `startSlide(id, slide, manualSource?)` (`src/components/catalog/review-sheet.tsx`):
  the per-slot regenerate already threads a source through
  `manualSource || row.imageSource || row.imageSlots.clean`, calls
  `/api/catalog/generate-images`, and persists results via `patchSlots` /
  `patchRow({ imageSource })`. The upload flow reuses this exact path.

So the feature is: **receive a file → store it → set it as `imageSource` → drive
the existing clean+scene regeneration.**

## User flow

1. In the review panel, Frina clicks **„Качи своя снимка"** under a product's image
   tiles and picks an image file (optionally ticking „Използвай точно както е
   качена").
2. The browser uploads the file to `POST /api/catalog/upload-source`, which stores
   it in durable Storage and returns a stable public URL.
3. The browser sets `row.imageSource = url` (persisted) and regenerates:
   - **Default (house style):** call `generate-images` with
     `sourceRef = url, slides = ["clean", "scene"]`. The clean slide is composited
     to white by our own code (free); the scene is an AI render off the photo.
   - **As-is:** set `imageSlots.clean = url` directly (the photo *is* the hero,
     no compositing), and call `generate-images` with
     `sourceRef = url, slides = ["scene"]`.
4. The two tiles show the existing per-slot "generating" spinner while they redraw,
   then update in place. The brand tile never moves.

## Components

### 1. Upload endpoint — `POST /api/catalog/upload-source` (new)

- Auth-gated (`getAuthUser`), `runtime = "nodejs"`, `dynamic = "force-dynamic"`.
- Accepts multipart `file`. Validates: MIME is `image/*` (jpeg/png/webp), size
  ≤ ~10 MB. Rejects anything else with a 400 and a Bulgarian message.
- Stores to the existing `MEDIA_BUCKET` (public) under a stable key derived from
  the product's id/SKU/slug, e.g. `catalog/<idPart>-source.<ext>`, `upsert: true`
  so a re-upload overwrites and the URL stays stable. Reuses the same
  Storage/`getPublicUrl` pattern as `rehostImage` in `src/lib/social-image.ts`.
- Returns `{ ok: true, url }`. The URL contains `/storage/v1/object/public/`, so
  `isOwnStorageUrl` is true downstream and the engine fetches it directly.
- The body carries the product identity (`productId?`, `sku?`, `name`) so the key
  matches the product's other image keys (`catalogKeyBase`).

### 2. Generation — reuse `generate-images`, add the as-is clean path

- **House style:** no engine change. `generate-images` already accepts
  `{ sourceRef, slides }`; passing the uploaded URL as `sourceRef` and
  `slides: ["clean","scene"]` reproduces a normal generation off that source.
- **As-is:** the client skips regenerating the clean slide and sets
  `imageSlots.clean = uploadedUrl` directly, requesting only `slides: ["scene"]`.
  No new server branch is required — the "as-is" behaviour lives entirely in the
  client's choice of what to request and what to store. (If we later want a
  server-side light background-clean for as-is, that becomes a `mode` flag; out of
  scope for v1.)

### 3. Review panel UI (`review-sheet.tsx`, image panel ~line 2396+)

- Under the three tiles: a file input styled as the **„Качи своя снимка"** button
  and a small checkbox **„Използвай точно както е качена"**.
- A new handler `uploadSource(id, file, asIs)`:
  1. POST the file to `upload-source`; on failure surface `imageError` and stop.
  2. `patchRow(id, { imageSource: url })`.
  3. If `asIs`: `patchSlots(id, { clean: url })` then `startSlide(id, "scene", url)`.
     Else: run clean and scene, each via the existing `startSlide(id, slide, url)`
     (or a small helper that requests both in one `generate-images` call for
     `["clean","scene"]`). Reuse `busySlot`/panel spinner state so tiles show
     progress and finished tiles stay put.
- The panel already tracks a single busy slot; uploading redraws two slots, so the
  handler sets the relevant tiles busy (clean+scene) and clears them as each lands.

### 4. Persistence & tab-clobber safety

- `imageSource` and `imageSlots` are already part of the batch row and already
  persisted through the existing debounced merge-writer (which re-reads the fresh
  batch and only sets the fields it owns). No new persistence path — the upload
  handler writes through the same `patchRow`/`patchSlots` the per-slot buttons use,
  so a second open tab cannot clobber the uploaded source.

## Cost

An upload + redo spends about **one AI credit (≈ €0.06)** — only the scene. The
clean slide is free (own-code composite, or the uploaded photo used as-is). The
brand slide is never touched. The existing credit gate in `generate-images`
(`canAfford` before the scene job) still applies unchanged.

## Error handling

- Non-image / too large → 400 with a Bulgarian message; nothing on the row changes.
- Upload succeeds but a slide fails → the succeeded slide still lands (existing
  per-slide independence); the error surfaces on the row and she can retry the slot.
- Storage write failure → 502 with a Bulgarian message; no partial state.

## Out of scope (v1)

- Redrawing the brand-logo slide from a photo.
- Re-pushing images for an **already-live** CloudCart product from a new upload.
  The same mechanism extends there (the approve/update path already pushes slides),
  but v1 targets the review panel. Fast follow if wanted.
- Server-side background-clean for the as-is path (client uses the photo raw).

## Files touched

- `src/app/api/catalog/upload-source/route.ts` — new.
- `src/components/catalog/review-sheet.tsx` — upload button, tickbox, `uploadSource`
  handler, wiring to `busySlot`/`patchSlots`/`patchRow`.
- `src/lib/catalog-images.ts` — no change expected (own-Storage URL already
  supported); confirm `catalogKeyBase`/key derivation is importable or mirror it in
  the new route.
- Possibly `src/lib/social-image.ts` — reuse or lightly factor the Storage upload
  helper if the new route can share it.
