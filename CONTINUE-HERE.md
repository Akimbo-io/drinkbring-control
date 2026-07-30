# CONTINUE HERE — DrinkBring session handoff (2026-07-30)

Cross-machine handoff so a fresh Claude session (e.g. on the MacBook) can continue
seamlessly. The detailed per-session memory lives in the Windows Claude auto-memory
(`~/.claude/projects/.../memory/`) which does NOT sync across machines — this file +
the Obsidian vault note (`ObsidianVault/drinkbring/index.md`) are the transferable
summary. Repo: `Akimbo-io/drinkbring-control` (gh: Timscore25).

> `HANDOFF.md` in this repo is a SEPARATE, older doc (Valentin → Nicky about the
> Content Studio / multi-business publishing). This file is the current session handoff.

## Current state (all shipped + live)

- Branch **`fix/real-brand-logos`** was **MERGED into `main` and deployed** on 2026-07-29.
  `main`, `origin/main`, and the branch are all at the same commit. Pushing to `main`
  **auto-deploys** to `drinkbring-dashboard.vercel.app`.
- **`main` is owned by teammate Nikola Kostov.** The normal flow is PRs that Nikola
  merges; direct pushes to `main` are fine when the user explicitly says so (they did
  for this work). Always `git fetch` before pushing so you only ever fast-forward.
- ⚠️ The old global rule "Alexander owns main, never merge" is **Polymarket-only, NOT
  DrinkBring** — corrected in `~/.claude/CLAUDE.md`. Do not apply it here.

## What shipped in this run (2026-07-28 → 30)

1. **Merged the whole feature branch to main + deployed** — scenes (composition E,
   badge-free), copy polish (proofread + CTA + source note), Код-first dedup, and the
   new upload feature. Auto-merge with the concurrent `main` work (mobile review flow +
   stock quantity, both by Timscore25, merged by Nikola) was conflict-free; both feature
   sets verified present and `pnpm build` green before push.
2. **Upload-your-own source photo** (review panel). „Качи своя снимка" button uploads a
   bottle photo → `POST /api/catalog/upload-source` (stores in Supabase `media` bucket)
   → becomes the row's `imageSource` → redraws studio + scene (brand slide untouched).
   „Използвай точно както е качена" tickbox uses it as-is. Spec + plan in
   `docs/superpowers/{specs,plans}/2026-07-29-catalog-upload-source-photo*`. New
   `src/lib/catalog-source-upload.ts` + route; UI in `src/components/catalog/review-sheet.tsx`
   (prop threads ReviewSheet → ProductPanel → ImagePanel like `onGenerateSlide`).
3. **Review panel locked to a fixed height** (`sm:h-[92vh]` / `sm:h-full`, was `sm:h-auto`)
   so it no longer resizes between products. Footer pinned to the bottom, body scrolls.
4. **Wired the clear-glass studio composer into LIVE image generation.**
   `generateProductImages` clean slide now does `composeStudioNoKey(buf) ?? composeCleanStudio(buf)`
   then AI fallback. `composeStudioNoKey` got the same corner guard so it self-rejects
   coloured-background sources (no regression). Verified end-to-end
   (`scripts/_verify-wiring.mts`): a clear bottle now renders the grounded no-key result
   at zero AI cost. NOTE: the no-key render frames the bottle a touch **smaller** than the
   old composer — tunable via `CATALOG_STUDIO_MAXW` / `_BASE` if a size-match is wanted.

## The catalog product pipeline (the "consistent method")

Runbook: **`docs/catalog-product-pipeline.md`**. Per product: 3 image slides
(СТУДИО = `composeStudioNoKey`, МАРКА = brand slide cached per brand, СЦЕНА = kie scene,
composition E, badge-free) + copy (`generateAiDescription` → `polishProductCopy`:
BG proofread + CTA + source note) + **Код-first dedup** (`findCatalogDuplicates` matches
the variant SKU/Код before fuzzy name — `src/lib/catalog-dedup.ts`).

## The "Нови продукти · 190" batch

Batch id `2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c`. It came from Frina's full **686-row**
goods list (`Стоки DrinkBring.xlsx`); the system correctly split it into **497 already
in shop + 188 genuinely new + 1 no-Код** (JW Black 200ml). No real internal duplicates
(the "same name, different Код" pairs are legit bottle-size variants). Audit tools:
`scripts/_r3-batch-audit.mts`, `scripts/_r3-source-file-audit.mts`, `scripts/_dupe-audit-fuzzy.mts`.

## Loose / uncommitted work (NOT this session's)

A concurrent session works this repo. Its in-progress changes were preserved on branch
**`wip/parallel-uncommitted-2026-07-30`** (pushed), NOT merged to main:
- `package.json` / `pnpm-lock.yaml`: drops `framer-motion` + `recharts` (verified unused
  in `src/` — a safe dead-dep cleanup, just not ours to land).
- `src/lib/image-search.ts`: +3 clip-art hosts to the `UNUSABLE_HOSTS` blocklist.
- `src/app/(dashboard)/loading.tsx`, `src/lib/variant-hint.ts`: new files, not yet wired in.
Leave these for that session (or the user) to finish; don't assume they're complete.

## Conventions (carry these)

- **Reply in English**; Bulgarian only for product UI/copy. **Never em dashes** in replies
  or generated copy (commas/parentheses).
- Work on a topic branch; `pnpm` only (never `npm install`). Verify with `pnpm build`
  (real type gate — `tsconfig` includes `**/*.mts`, so a broken scratch script can fail the
  build) + `pnpm lint`. No unit-test framework; `.mts` scripts run via `npx tsx`.
- Persist review-batch rows only via `patchRow` / `patchSlots` (debounced merge-writer —
  a second open tab can otherwise clobber writes). Storage files are always safe to overwrite.
- CloudCart Код/SKU is on the **variant** (`variant.sku` → `item_id` → product); mirror
  `products.sku` is unreliable.

## Open / deferred (non-blocking)

- Studio no-key render is slightly smaller than the old one — offer a size-match if the user wants.
- `sourceKeyBase` doesn't slug the `sku` (hardening); `scripts/_verify-source-upload.mts` leaves
  a test object in the `media` bucket.
- Dictador 24098 was resolved (it's a gin, not rum) earlier in the branch.
