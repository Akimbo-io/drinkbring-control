# CONTINUE HERE — DrinkBring session handoff (2026-09-26)

Cross-machine handoff so a fresh Claude session (e.g. on the MacBook) can continue
seamlessly. The detailed per-session memory lives in the Windows Claude auto-memory
(`~/.claude/projects/.../memory/`) which does NOT sync across machines — this file +
the Obsidian vault note (`ObsidianVault/drinkbring/index.md`) are the transferable
summary. Repo: `Akimbo-io/drinkbring-control` (gh: Timscore25).

## 2026-09-26 — stock numbers (same branch `frina-asks`, still NOT pushed)

The team's chat (2026-09-25) reported two stock problems; both were the dashboard's:
- **Update-in-place never wrote stock** (Au Vodka, code 22262: „обновен #7470“, shop
  still 0). `approve-product` `action:"update"` now calls `patchVariantQuantity` when the
  sheet count differs from the live variant (`findVariantsBySku` already returned it).
  Au Vodka's real count is unknown to us — the team re-runs the update or types it in admin.
- **New products showed ∞**: created with `tracking:"no"` (the July default assumed
  untracked was the shop's norm; counted 2026-09-26: 2,937 of 2,947 track stock, the 10
  untracked were all ours). Default flipped to tracked (server `p.trackStock === false ?
  "no" : "yes"`, drawer checkbox default on, relabelled „Брои наличността“). Nine live
  products switched to `tracking:"yes"` (spec table); 8581 Lorusso (hidden, no count) left.
- `scripts/_image-gate.test.mts` is red on the untouched tree too (file-level "test
  failed", imports only `image-search`) — pre-existing, not from this work; 90/91 pass.
- Open: the team wants a 20–30 min recorded walkthrough of the upload flow (Tim schedules);
  deploy needs Nikola's merge first.

## 2026-09-22 — Frina's September asks (branch `frina-asks`, NOT pushed)

Spec: `docs/superpowers/specs/2026-09-22-frina-asks-design.md`. API probe log:
`docs/cloudcart.md` → "Probed 2026-09-22". Vault:
`ObsidianVault/drinkbring/cloudcart-api-limits-photos-tags-search.md`.

Done on the branch (typecheck, lint and 3 test suites green):
- **Blog**: FAQ answers + snippet box keep inline bold (the raw `<strong>` on six live
  articles came from `esc()`); `src/lib/blog-polish.ts` = proofread (Claude, delimited
  text blocks, per-field acceptance gate) + glossary + Frina's dash rule (" - "), run on
  generate/regenerate/revise and on demand (`proofreadPost`, POST `/api/blog/[id]/proofread`,
  priced `blog.proofread`); placeholder detection covers "(Данни: …)"; leva prices warn.
  Published posts are editable (SEO, „Пренапиши с AI", „Провери правописа") and synced to
  the shop via `updateBlogPost` → `PATCH /posts/{id}` (`syncPublishedPost`, live-mode gated).
- **One-off repair of the 6 live articles**: `npx tsx scripts/blog-repair-published.mts`
  (dry run) / `--commit` / `--restore <backup>`. Backups in `.repair-backups/` (gitignored).
  Frina's two wrong corrections were skipped on purpose („коригира", „придават" are correct);
  the unfilled `[ДАННИ: година на основаване]` in post 3 became "1769 г." (Gordon's).
- **Calendar**: `/social/plan` follows her template (`src/lib/social-plan-template.ts`,
  pure; `slotTemplate(slot_at)` recovers a slot's role from its time, no new column).
  Deals are operator-filled placeholders (PATCH `/api/social/plan/slot/[id]`); zodiac notes
  in `app_settings.zodiac_notes` (PUT `/api/social/plan/zodiac`). ⚠️ **db/055 is not applied
  in the live Supabase** (`content_plans` → 404): apply it before showing the page.
- **Cigars**: cigar-sommelier prompt + in-store/18+ notice (`CIGAR_NOTICE_BG`), no delivery
  CTA; cigar-aware blog; her sheets parse (`Downloads/DrinkBring_Cigars_30.xlsx`,
  `налични пури.xlsx`). ⚠️ No „Пури" category in the shop (create in admin, set
  `CLOUDCART_CIGAR_CATEGORY_ID`); the sheets carry no photos.
- **approve-product** now attaches photos BEFORE creating the variant: that is what makes
  the shop keep the main photo (measured with three throwaway products). Existing broken
  products were fixed live with a `draft` yes→no flip.

Measured facts that shape what is left:
- Product photo after upload: the shop locks the main photo when the first variant is
  created or a draft is published, so photos must be attached before the variant (fixed).
  A `draft` yes→no flip repairs an existing product; the storefront page cache
  (`x-cache: HIT`) can lag. Frina's video (Downloads, 2026-09-21) showed the symptom.
- Product tags: not in the v2 API at all. The storefront search (`?query=`, never `?q=`)
  matches words in the long and short description, so a keywords line in the description is
  the substitute — Frina/Tim to decide the wording; bulk write = separate approved run.

Live changes made from this branch: see the table at the end of the spec.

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
