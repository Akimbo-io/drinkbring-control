---
name: change-product-copy-style
description: Use when the user wants to change how product descriptions are written - length, tone, structure, the subheading under the title, the Google meta description, the closing call-to-action, the "information is from the official site" note, or recurring spelling fixes ("описанията да са по-кратки", "друг тон за продуктите", "махни призива", "смени изречението накрая", "все пише рум вместо ром").
---

# Change the product description style

New products get their text in two steps (see `docs/catalog-product-pipeline.md` section 2):
1. **Generate**: `generateAiDescription()` in `src/lib/ai-enrichment.ts` returns subheading + SEO meta
   description + description in one Claude call.
2. **Polish**: `polishProductCopy()` in `src/lib/copy-polish.ts` proofreads the Bulgarian, then appends a
   call-to-action and a source note.

Changing these does NOT touch descriptions already in the shop. New text reaches the shop only through the
review screens, product by product, with a human click (and live mode on).

## Where each thing lives

| Change | File and symbol |
|---|---|
| Structure, length (150-250 words), tone, bans for NEW descriptions | `SYSTEM_PROMPT` in `src/lib/ai-enrichment.ts` |
| Same, when improving an EXISTING description ("Подобри с AI" in the push dialog) | `REFINE_SYSTEM_PROMPT` in `src/lib/ai-enrichment.ts` (keep it consistent with `SYSTEM_PROMPT`) |
| Google meta description rules (125-150 chars) | `SEO_RULES` in `src/lib/ai-enrichment.ts` (shared by both calls, plus `SEO_ONLY_SYSTEM`) |
| Subheading under the product title | the "ПРАВИЛА ЗА ПОДЗАГЛАВИЕТО" part of `SYSTEM_PROMPT`; cleanup in `normalizeSubheading()` |
| Proofreading behaviour | `PROOF_SYSTEM` in `src/lib/copy-polish.ts` |
| Always-fix word swaps (e.g. "рум" → "ром") | `GLOSSARY` / `fixBulgarianGlossary()` in `src/lib/copy-polish.ts` |
| Closing call-to-action sentences | `CTA_TEMPLATES` in `src/lib/copy-polish.ts` |
| "Информацията за продукта е взета от официалния сайт на ..." | `buildSourceNote()` in `src/lib/copy-polish.ts` |

## Steps

1. Edit the right place. Rules that must stay:
   - the first two answer lines `ПОДЗАГЛАВИЕ: ...` and `SEO: ...` and the empty line after them: the code
     parses them (`scripts/_seo-marker.test.mts` guards this);
   - never invent facts (years, awards, ABV, ingredients); no health claims; no long dashes (—);
   - no "Купи СЕГА"-style shouting, no exclamation marks.
2. **If you change `CTA_TEMPLATES` or `buildSourceNote()`**, update `CTA_RE` / `SOURCE_RE` in the same file so
   the new wording is recognised and stripped on a re-run. Otherwise products polished twice get two CTAs.
   Each CTA must keep the word "DrinkBring" and stay gender-safe (no "го/я" pointing at the product).
3. Tests and build:
   ```bash
   npx tsx --test scripts/_seo-marker.test.mts
   pnpm build
   ```
   Quick check of a CTA change without AI (glossary + CTA + source only):
   ```bash
   npx tsx -e '(async () => { const c = await import("./src/lib/copy-polish"); console.log(await c.polishProductCopy({ sku: "123", name: "Glenfiddich 12", subheading: "Уиски Гленфидих 12 г. 700 мл 40%", brand: "Glenfiddich", description: "Пробен текст за рум." }, { proofread: false })); })()'
   ```
4. Optional real sample (one Claude call per product, ask the user first): `pnpm dev` with
   `LIVE_MODE_LOCKED=true`, open `/catalog/review`, upload a small sheet or open a saved batch from
   `/catalog/queue`, and generate the description for one product. The "describe" step touches no shop.
   Do not press the button that creates the product in the shop.
5. Release with the `safe-release` skill. In the Bulgarian summary say that only new or regenerated texts
   follow the new style; old ones in the shop stay until someone regenerates and approves them.
