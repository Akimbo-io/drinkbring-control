---
paths:
  - "src/components/catalog/**"
  - "src/lib/catalog*"
  - "src/lib/sheet-*"
  - "src/lib/review-batches.ts"
  - "src/lib/za-redakcia*"
  - "src/lib/copy-polish.ts"
  - "src/lib/ai-enrichment.ts"
---

# Catalog traps

- **Review screen**: `src/components/catalog/review-sheet.tsx` holds the state and every save; the look is in
  `src/components/catalog/review/`: `product-panel.tsx` (the drawer), `image-panel.tsx` (pictures), `related-products.tsx`,
  `duplicate.tsx`, `row.tsx` (one row), `groups.tsx` (piles, tabs), `save-dialog.tsx`, `scene.ts`, `parts.tsx` (shared pieces).

- **Review batches**: write only via `patchRow` / `patchSlots` (debounced merge-writer); a second open tab can
  otherwise overwrite someone's edits.
- **Copy CTA**: `copy-polish.ts` strips an old call-to-action with `CTA_RE` before adding a new one. If you change
  the CTA wording in `CTA_TEMPLATES`, update `CTA_RE` too, or re-runs will stack two CTAs.
- **„За редакция“** compares the newest stock list with the live shop. Every uploaded stock list (most rows already in
  the shop, with quantities) feeds it through `goodsStateFromUpload()`; a supplier order does not replace it.
- **A suggested duplicate is not a match**: only `dedupState()` says whether a row is in the shop.
