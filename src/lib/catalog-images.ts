/**
 * Per-product image generation for newly-imported catalog rows.
 *
 * Ports Valentin's 3-slide spec from drinkbring-product-catalog/scripts/
 * image-generation/README.md. Three images per product, generated in parallel:
 *
 *   1. Clean white studio shot with DrinkBring badge stamped (kie_clean.py)
 *   2. Brand logo on white with DrinkBring badge (Valentin spec'd this but
 *      never built it — see lib/brand-logo.ts; uses Clearbit + Claude-haiku
 *      to derive the brand domain, no kie.ai cost)
 *   3. Category-aware lifestyle scene (kie_batch.py)
 *
 * The source `filesUrl` for slides 1 & 3 is found via DuckDuckGo image search
 * since sheet-uploaded products have no photo yet. kie.ai keeps the bottle/box
 * artwork intact when fed a real reference image, so the prompt is faithful
 * only as long as DDG found a real bottle photo. Results are re-hosted to the
 * durable Supabase `media` bucket so URLs survive kie.ai's temporary CDN.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";
import {
  generateImageFromRef,
  rehostImage,
  uploadImageBuffer,
} from "@/lib/social-image";
import { generateImage, pollKieJob, submitKieJob } from "@/lib/kie";
import { findProductSourceImageDetailed } from "@/lib/image-search";
import { competitorPhotoCandidates, supabaseCompetitorPhotoDb } from "@/lib/competitor-photos";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { composeStudioNoKey } from "@/lib/studio-nokey";
import { generateBrandSlide, type BrandSlideSource } from "@/lib/brand-logo";
import { catalogAiProvider } from "@/lib/catalog-ai-provider";
import { sanitizePngForCanvas } from "@/lib/png-sanitize";
import { drawBadge } from "@/lib/badge";
import {
  drawContactShadow,
  placeSubject,
  studioCanvasSize,
  studioGeometry,
} from "@/lib/studio-layout";

/**
 * How the clean studio slide is produced:
 *   "code" (default) — no kie.ai: white-key the found photo's background to pure
 *     white in code, centre the bottle, stamp the badge. Free + instant. Falls
 *     back to "ai" automatically when the source isn't a bottle-on-white.
 *   "ai" — the original behaviour: kie.ai img2img cleans + upscales the source.
 * Flip via env CATALOG_CLEAN_STUDIO_MODE=ai (or change the default here) to fully
 * revert to the AI-only studio. Which AI provider (kie.ai or OpenAI) is chosen by
 * CATALOG_AI_PROVIDER, see src/lib/catalog-ai-provider.ts.
 */
const CLEAN_STUDIO_MODE: "code" | "ai" =
  process.env.CATALOG_CLEAN_STUDIO_MODE === "ai" ? "ai" : "code";

/**
 * How the lifestyle scene slide is produced:
 *   "ai" (default) — an AI render places the product into a category lifestyle
 *     scene. The look the catalog shipped with and that Frina expects. The review
 *     screen renders it async on kie.ai (submitCatalogScene / pollCatalogScene).
 *   "glossy" — no AI: isolate the product off its white studio background in
 *     code, stand it on a dark reflective floor, and mirror it (bottle + box).
 *     Deterministic and free, but reads as "product on a black background" and
 *     its white-key can punch holes in white labels on clear bottles — so it is
 *     OPT-IN, not the default. Enable per-env with CATALOG_SCENE_MODE=glossy.
 */
const SCENE_MODE: "glossy" | "ai" =
  process.env.CATALOG_SCENE_MODE === "glossy" ? "glossy" : "ai";

/**
 * Reflection strength for BOTH code-composited mirrors — the clean studio slide
 * (always on) and the opt-in glossy scene. Deliberately SUBTLE by default —
 * Frina's note was that a sleek, faint reflection reads better than a full
 * mirror (a heavy reflection fights busy gift-box artwork and any reflection
 * already baked into the source photo). Tunable without a code change:
 *   CATALOG_SCENE_REFL_OP  — opacity at the contact line (0..1, default 0.18)
 *   CATALOG_SCENE_REFL_LEN — how far down it fades, as a fraction of product
 *                            height (0..1, default 0.32)
 */
const num = (v: string | undefined, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};
const SCENE_REFL_OP = Math.min(1, num(process.env.CATALOG_SCENE_REFL_OP, 0.18));
const SCENE_REFL_LEN = Math.min(0.99, num(process.env.CATALOG_SCENE_REFL_LEN, 0.32));

/**
 * The studio slide copies DrinkBring's OWN product photography rather than
 * inventing a look. Measured off three live shop images (Prosecco / Bombay
 * Sapphire / Johnnie Walker Red):
 *
 *   bottle    84.9% · 62.0% · 84.8% of frame height  → tall bottles fill ~85%
 *   mirror     4.7% ·  4.5% ·  4.3% of bottle height → a SHORT contact reflection
 *   opacity    0.69 ·  0.65 ·  0.65 at the contact line → strong, not a faint wash
 *
 * So the house mirror is short and strong, the opposite of the long faint fade
 * the glossy SCENE wants on its dark floor — hence separate constants from the
 * SCENE_* pair above.
 *
 * TOP/BASE are the two guide lines the designer rules on the canvas before
 * placing anything (visible in the shop's own screen recording). Re-measured on
 * two live images with different aspect ratios, they agree to within 1%:
 *
 *              bottle top   bottle base
 *   Monkey        7.9%         95.1%
 *   Contesse      8.4%         94.1%
 *
 * REFL_OP/_LEN are fitted to the shop's Le Contesse image directly: its
 * reflection's opacity against depth below the contact line is an exponential,
 * 0.88·e^(-u/0.03) with u in bottle heights, which holds to within a few percent
 * from the contact all the way out to where it disappears at ~10%.
 *
 * Tunable without a deploy: CATALOG_STUDIO_TOP / _BASE / _MAXW / _REFL_OP /
 * _REFL_LEN.
 */
const STUDIO_TOP = Math.max(0, num(process.env.CATALOG_STUDIO_TOP, 0.08));
const STUDIO_BASE = Math.min(0.999, num(process.env.CATALOG_STUDIO_BASE, 0.89));
/** Widest the product may go, as a fraction of the frame. Only bites on squat
 *  products; a normal bottle is height-limited by the guides above. */
const STUDIO_MAXW = Math.min(0.99, num(process.env.CATALOG_STUDIO_MAXW, 0.86));
/** Badge corner-dodging (PR #80) is OFF: the client's rule since Oct 2026 is the
 *  same logo, same size, same bottom-right place on every image, even when a
 *  frame-filling gift set reaches under it. CATALOG_STUDIO_BADGE_DODGE=1 opts
 *  back into hopping to the calmer corner. Same default as studio-nokey.ts. */
const STUDIO_BADGE_DODGE = process.env.CATALOG_STUDIO_BADGE_DODGE === "1";
/** Same rule for the AI lifestyle scene: the badge stays bottom-right (the scene
 *  prompt already keeps that corner clear of the glass). =1 re-enables dodging. */
const SCENE_BADGE_DODGE = process.env.CATALOG_SCENE_BADGE_DODGE === "1";
/** Opacity where the reflection meets the bottle. */
const STUDIO_REFL_OP = Math.min(1, num(process.env.CATALOG_STUDIO_REFL_OP, 0.55));
/** How fast it dies away, as a fraction of the bottle's height: the reflection
 *  loses ~63% of its strength over this distance.
 *
 *  Fitting the shop's own image gives 0.88 / 0.03 — bright on contact, gone
 *  quickly. Frina picked softer and longer than that off three side-by-side
 *  renders ("меко и дълго"), so this is her call, not the measurement's. The
 *  measured curve is still what the shape is built on; only where it starts and
 *  how far it runs moved. */
const STUDIO_REFL_LEN = Math.min(0.99, num(process.env.CATALOG_STUDIO_REFL_LEN, 0.08));
/** Skip this much of the bottle's height at the base before reflecting, so a lit
 *  base rim or a glass punt does not mirror into a bright blob under the
 *  product. The skipped rows land behind the bottle, so the frame loses nothing.
 *  0 reflects from the contact line up. */
const STUDIO_REFL_SKIP = Math.min(0.5, Math.max(0, Number(process.env.CATALOG_STUDIO_REFL_SKIP) || 0.04));

const LOGO_PATH = path.join(process.cwd(), "public/brand/drinkbring-logo.png");

/**
 * Stamp the DrinkBring badge bottom-right on any AI-generated slide.
 *
 * The kie.ai prompts ask the model to REMOVE any existing sticker so we don't
 * end up with two stickers; we then composite a fresh, sharp one back on top
 * here so the final image is reliably on-brand. The badge PNG is a black-
 * square mark, so we clip to the inscribed circle the way blog-cover.ts does,
 * dropping the black corners. Errors are logged but do NOT fall back to the
 * untouched plate — that's what was hiding the missing-badge bug. If the badge
 * file is missing the operator should see it loudly, not get unbranded shots.
 */
async function stampDrinkBringBadge(
  baseImage: Buffer,
  opts: { avoidBusyCorner?: boolean } = {},
): Promise<Buffer> {
  if (!fs.existsSync(LOGO_PATH)) {
    throw new Error(`DrinkBring badge missing at ${LOGO_PATH}`);
  }
  // kie/OpenAI PNGs carry a C2PA `caBX` chunk that the pinned @napi-rs/canvas
  // 1.0.0 decoder rejects as "Invalid SVG image". Strip it before decoding so
  // the badge actually composites instead of fail-soft shipping un-badged.
  const base = await loadImage(sanitizePngForCanvas(baseImage));
  const canvas = createCanvas(base.width, base.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(base, 0, 0);

  drawBadge(ctx, await loadImage(LOGO_PATH), base.width, base.height, opts);

  return canvas.toBuffer("image/png");
}

/** Lifted verbatim from Valentin's kie_batch.py SCENES dict. */
const SCENES: Record<string, string> = {
  "Шотландско уиски":
    "moody premium whisky bar, dark polished wood bar top, warm amber backlight, soft golden bokeh of bottles behind, a crystal tumbler with ice and a few water droplets beside it, cinematic shallow depth of field",
  "Американско уиски / Бърбън":
    "rustic American bourbon bar, reclaimed dark wood, warm tungsten glow, smoky atmosphere, a rocks glass with a large ice cube nearby, cinematic depth of field",
  "Руска водка":
    "sleek icy scene, frosted surface with crushed ice and frost vapor, cool blue-white light, minimalist premium look, water droplets, shallow depth of field",
  "Джин":
    "fresh botanical scene, juniper branches, citrus slices and herbs on a light marble surface, bright airy daylight, a coupe glass nearby, clean premium look",
  "Коняк и Бренди":
    "warm leather lounge, mahogany side table, soft golden lamp light, a snifter glass nearby, refined cozy atmosphere, shallow depth of field",
  "Ликьор":
    "cozy intimate bar nook, warm amber light, dark wood, a glass with ice nearby, soft bokeh, cinematic depth of field",
  "Ром":
    "warm tropical tiki bar, weathered wood, golden sunset light, hints of lime and sugar cane, a tumbler with ice nearby, cinematic depth of field",
};
const DEFAULT_SCENE =
  "premium bar setting, warm cinematic light, soft bokeh, a glass nearby, shallow depth of field";

/** Loose category fallback so "Уиски" (no qualifier) still maps to a scene. */
function pickScene(category: string | null | undefined): string {
  if (!category) return DEFAULT_SCENE;
  if (SCENES[category]) return SCENES[category];
  const c = category.toLowerCase();
  if (c.includes("уиски") && c.includes("бърбън")) return SCENES["Американско уиски / Бърбън"];
  if (c.includes("уиски")) return SCENES["Шотландско уиски"];
  if (c.includes("водка")) return SCENES["Руска водка"];
  if (c.includes("джин") || c.includes("gin")) return SCENES["Джин"];
  if (c.includes("коняк") || c.includes("бренди")) return SCENES["Коняк и Бренди"];
  if (c.includes("ликьор")) return SCENES["Ликьор"];
  if (c.includes("ром") || c.includes("rum")) return SCENES["Ром"];
  return DEFAULT_SCENE;
}

const CLEAN_PROMPT =
  "Remove the round DrinkBring sticker/watermark from this product photo completely, leaving no trace. " +
  "Keep the bottle and its gift box (if present) exactly as they are: same shape, same liquid colour, " +
  "and the EXACT label and box artwork unchanged. Do not alter, translate or invent any text. " +
  "Plain pure white background, product centered, sharp studio product photo. Square 1:1.";

/** Bottle only — never the gift box. The prompt used to ask for "the product (and
 *  its box if present)", which made the model carry a box over from the reference
 *  and even invent one for box-less bottles. Frina wants the scene to be the
 *  bottle and its glassware, so the box is now excluded explicitly. */
function buildScenePrompt(scene: string): string {
  return (
    "Photorealistic premium lifestyle product scene, an intimate warm close-up. " +
    "Use ONLY the bottle from the reference image, kept STANDING and UPRIGHT (never poured or tilted). " +
    "Keep the bottle shape, liquid colour and the EXACT label artwork and text identical to the reference; " +
    "do NOT alter, translate, redraw or invent any label detail or text. " +
    "Do NOT include a gift box, carton, tube, tin or any packaging, even if the reference shows one. " +
    "Remove any round sticker or watermark from the bottle. " +
    `Place the bottle standing on a surface in a ${scene}. ` +
    // House style = composition "E": an intimate close-up with the bottle as the
    // hero and a poured glass of its serve beside it. The badge is stamped small
    // in the bottom-right afterwards, so the glass goes to the LEFT of the bottle
    // and that one corner is kept clear so the stamp never covers the drink.
    "COMPOSITION: an intimate, appetizing close-up. Stand the bottle slightly RIGHT of centre as the clear hero; " +
    "just to its LEFT, a freshly poured glass of the drink with ice catching the light, close to the bottle. " +
    "Warm, inviting, shallow depth of field, the bottle in sharp focus. " +
    "Keep the extreme BOTTOM-RIGHT corner clear of the glass (only surface or soft background there) " +
    "so a small logo can sit there. Square 1:1."
  );
}

/**
 * Build the clean studio slide from the found product photo WITHOUT kie.ai.
 * White-keys the background away, stands the product on a floor line with a
 * faded MIRROR of itself underneath, and stamps the DrinkBring badge. Whatever
 * is inside the source silhouette reflects together, so a bottle and its gift
 * box mirror as one — the reflection Frina asked for on the studio slide.
 *
 * Free and instant, but it only works when the source really is a product on a
 * light background — returns null when it isn't (corners not white, or nothing
 * got removed), so the caller falls back to the kie.ai studio.
 *
 * The white-key leak that made the glossy SCENE punch black holes in clear-glass
 * labels is harmless here: this plate is white, so a leak reads as white exactly
 * as it did before the reflection existed.
 */
export async function composeCleanStudio(srcBuf: Buffer): Promise<Buffer | null> {
  const src = await loadImage(sanitizePngForCanvas(srcBuf));
  const w = src.width;
  const h = src.height;
  if (w < 200 || h < 200) return null;

  const work = createCanvas(w, h);
  const wctx = work.getContext("2d");
  wctx.drawImage(src, 0, 0);
  const id = wctx.getImageData(0, 0, w, h);
  const d = id.data;

  // Bail unless the source has a background we can drop — near-white (a studio
  // photo) OR already transparent (a PNG cutout, which is what the image search
  // returns most of the time). Cutouts used to be refused here: their corners
  // decode as 0,0,0, read as "busy/coloured scene", and the slide fell through
  // to a PAID AI render that has no mirror at all. Require ≥3 of 4 corners.
  const cornerAlpha0 = (x: number, y: number) => d[(y * w + x) * 4 + 3] < 16;
  const cornerBg = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return cornerAlpha0(x, y) || (d[i] >= 224 && d[i + 1] >= 224 && d[i + 2] >= 224);
  };
  const corners: Array<[number, number]> = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
  if (corners.filter(([x, y]) => cornerBg(x, y)).length < 3) return null;
  // A cutout arrives pre-isolated, so the white-key below is a no-op on it and
  // the "nothing got removed" guard must not fire.
  const cutout = corners.filter(([x, y]) => cornerAlpha0(x, y)).length >= 3;

  // Flood near-white inward from the borders → TRANSPARENT (it used to become
  // pure white). Transparency is what lets the mirrored copy fade out below;
  // over the white plate the result is identical for the upright product.
  const thr = 230;
  const near = (p: number) => {
    const i = p * 4;
    return d[i] >= thr && d[i + 1] >= thr && d[i + 2] >= thr;
  };
  const vis = new Uint8Array(w * h);
  const st: number[] = [];
  let keyedOut = 0; // background pixels actually removed — the real "did it work"
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!vis[p] && near(p)) { vis[p] = 1; st.push(p); }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (st.length) {
    const p = st.pop() as number;
    d[p * 4 + 3] = 0;
    keyedOut++;
    const x = p % w;
    const y = (p / w) | 0;
    if (x + 1 < w) { const q = p + 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (x - 1 >= 0) { const q = p - 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y + 1 < h) { const q = p + w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y - 1 >= 0) { const q = p - w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
  }
  // Anti-alias the cut. The flood above is all-or-nothing: a pixel at luminance
  // 229 stays fully opaque while its neighbour at 230 disappears, so the
  // silhouette comes out stair-stepped. The source photo's own edge WAS smooth —
  // the key throws that away, and the jagged outline is what reads as "pixelated"
  // once the bottle is composited onto the white plate. Give every surviving
  // pixel that touches a keyed one a partial alpha, proportional to how far below
  // the threshold it sits, which rebuilds the one-pixel soft edge the photo had.
  // Collected first and applied after, so a freshly-softened pixel cannot seed
  // further softening and eat inwards.
  {
    const SOFT = 196; // at or below this luminance the pixel stays fully opaque
    const feather: Array<[number, number]> = [];
    for (let p = 0; p < w * h; p++) {
      if (d[p * 4 + 3] === 0) continue;
      const x = p % w;
      const y = (p / w) | 0;
      const touchesCut =
        (x + 1 < w && d[(p + 1) * 4 + 3] === 0) ||
        (x - 1 >= 0 && d[(p - 1) * 4 + 3] === 0) ||
        (y + 1 < h && d[(p + w) * 4 + 3] === 0) ||
        (y - 1 >= 0 && d[(p - w) * 4 + 3] === 0);
      if (!touchesCut) continue;
      const i = p * 4;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum <= SOFT) continue; // solidly part of the product, leave it alone
      feather.push([p, Math.round((255 * (thr - lum)) / (thr - SOFT))]);
    }
    for (const [p, a] of feather) {
      d[p * 4 + 3] = Math.min(d[p * 4 + 3], Math.max(0, a));
    }
  }

  // Trim a BAKED-IN GROUND SHADOW before measuring anything. Stock photos very
  // often stand the bottle on white with a soft cast shadow under it. That
  // shadow is grey, not near-white, so the flood above cannot touch it and it
  // survives as part of the product — which poisons everything downstream at
  // once: the bounding box, the base guide the bottle is stood on, and the axis
  // the mirror flips about all land at the bottom of the SHADOW instead of at
  // the bottle's contact point.
  //
  // Measured on the Le Contesse Prosecco: 62px of shadow under a 1381px object.
  // The reflection therefore started 62px too low (a white gap under the bottle)
  // and the shadow got mirrored along with the glass, so the slide showed two
  // shadows and a gap where the shop's own image has one clean flip.
  //
  // A cast shadow is never as dark as the thing casting it, so the cut is
  // RELATIVE to this product's own darkest ink rather than an absolute grey:
  // walk up from the bottom to the last row still holding real ink and drop
  // everything below it. On a photo without a shadow — or on an alpha cutout —
  // the bottom row already qualifies and this is a no-op (measured 0-3px on five
  // of seven real sources; only the two images with a soft tail lost anything).
  // Trimmed COLUMN BY COLUMN, because a cast shadow spreads sideways past the
  // object that casts it. A whole-row cut can only find the deepest row still
  // holding ink anywhere across the frame, so under the middle of the bottle it
  // is right, while out at the sides — where the glass stops higher but the
  // shadow does not — it leaves a pale wedge behind. Drawn upright, that wedge
  // reads as a white band hugging the base, and it also drags the contact line
  // down with it. Frina: "what is this white stuff!? its messing up the whole
  // thing". Per column the cut follows the object's own silhouette instead.
  //
  // The per-column pass is GATED on the whole-frame pass having found a shadow
  // at all, and reaches only twice as deep as that shadow measured. Both guards
  // exist for the same reason: "pale at the bottom" only means shadow when there
  // is a shadow. Monkey Shoulder is translucent amber with no cast shadow, and
  // an ungated per-column cut read its own glass as one — chopping every column
  // back to whatever dark pixel it happened to contain and shredding the bottle
  // into vertical stripes.
  //
  // WHAT COUNTS AS A SHADOW: the pale tail below the last DARK ink must be SHORT.
  // The whole trim rests on "dark = the bottle, pale-below = shadow", but that is
  // false for a FROSTED bottle whose darkest artwork sits mid-label with lighter
  // print and clear glass below it — Grey Goose (goose crest at ~60%, then „GREY
  // GOOSE VODKA … FRANCE" in light grey down to the base) and Belvedere (building
  // at ~62%, then frosted „VODKA … POLAND" to the base) both read their entire
  // lower third as one long shadow and got chopped in half at the label.
  //
  // A real cast shadow is a short tail (~5% of the bottle: Le Contesse was 62px
  // under a 1381px object). A frosted lower body is a tall one (~30%). So gate the
  // trim on the tail being shadow-sized; a tall tail is the product, left alone.
  // This subsumes the earlier "cutouts are exempt" rule (a frosted cutout has the
  // same tall tail) while still trimming genuine shadows on white-bg photos.
  {
    const CUT = 0.3; // fraction of the way from the product's darkest ink to the key
    const rowMin = new Float32Array(h).fill(255);
    let inkFloor = 255;
    let lastY = -1;
    let firstY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] <= 12) continue;
        if (firstY < 0) firstY = y;
        lastY = y;
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum < rowMin[y]) rowMin[y] = lum;
        if (lum < inkFloor) inkFloor = lum;
      }
    }
    const cut = inkFloor + CUT * (thr - inkFloor);
    let contact = lastY;
    while (contact > 0 && rowMin[contact] > cut) contact--;
    const tail = lastY - contact;
    const objH = Math.max(1, lastY - firstY);
    // Only a short tail is a shadow. A tall one is the bottle's own frosted /
    // lightly-printed lower body — trimming it amputates the bottle.
    if (tail > 0 && tail <= objH * 0.18) {
      const band = 2 * tail;
      for (let x = 0; x < w; x++) {
        let colContact = contact;
        for (let y = contact; y > contact - band && y >= 0; y--) {
          const i = (y * w + x) * 4;
          if (d[i + 3] <= 12) continue;
          if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] <= cut) { colContact = y; break; }
        }
        for (let y = colContact + 1; y < h; y++) d[(y * w + x) * 4 + 3] = 0;
      }
    }
  }

  // Drop FLOATING leftovers before measuring. Source photos scraped off other
  // shops routinely carry a promo overlay ("MIX & MATCH 3 BOTTLES -10%"), a
  // marketplace watermark or a stray award seal. Those survive the white-key,
  // and because the bounding box below is the union of everything opaque, one
  // sticker in the top-left inflates the box — the fit then shrinks the bottle
  // and shoves it to the far side of a mostly-empty frame.
  //
  // Real products in a studio shot share a floor; overlays float. So: label the
  // opaque blobs, take the biggest as the product, and keep only blobs whose
  // BASE sits near the product's base. That keeps a bottle standing beside its
  // gift tube (same floor, both kept) and drops anything hovering in mid-air.
  // `blobOf` / `blobBase` outlive this block: the mirror below reflects each
  // OBJECT about its own base line, and that is the same labelling.
  const blobOf = new Int32Array(w * h).fill(-1);
  const blobBase: number[] = []; // lowest pixel — used to tell floor from float
  const colBottom = new Int32Array(w).fill(-1); // per column, its own last pixel
  {
    const lbl = blobOf;
    const boxes: Array<{ area: number; maxY: number }> = [];
    const stack: number[] = [];
    const opaque = (p: number) => d[p * 4 + 3] > 12;
    for (let p0 = 0; p0 < w * h; p0++) {
      if (lbl[p0] !== -1 || !opaque(p0)) continue;
      const id_ = boxes.length;
      boxes.push({ area: 0, maxY: -1 });
      lbl[p0] = id_;
      stack.push(p0);
      while (stack.length) {
        const p = stack.pop() as number;
        const b = boxes[id_];
        b.area++;
        const y = (p / w) | 0;
        if (y > b.maxY) b.maxY = y;
        const x = p % w;
        const push = (q: number) => {
          if (lbl[q] === -1 && opaque(q)) { lbl[q] = id_; stack.push(q); }
        };
        if (x + 1 < w) push(p + 1);
        if (x - 1 >= 0) push(p - 1);
        if (y + 1 < h) push(p + w);
        if (y - 1 >= 0) push(p - w);
      }
    }
    if (boxes.length > 1) {
      let main = 0;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].area > boxes[main].area) main = i;
      // Same floor, within 12% of the frame height. Generous enough for a short
      // gift box next to a tall bottle, tight enough to reject a corner sticker.
      const floor = boxes[main].maxY;
      const band = Math.round(h * 0.12);
      const keep = boxes.map((b, i) => i === main || b.maxY >= floor - band);
      for (let p = 0; p < w * h; p++) {
        const l = lbl[p];
        if (l >= 0 && !keep[l]) { d[p * 4 + 3] = 0; lbl[p] = -1; }
      }
    }
    for (const b of boxes) blobBase.push(b.maxY);

    // Where each COLUMN ends. This is the line the flip happens about, and the
    // reason is geometric: a bottle is photographed slightly from above, so its
    // base reads as an ELLIPSE, the front sitting lower in the frame than the
    // sides — 29px across the middle of the Le Contesse, 92px at the extremes.
    //
    // Flip such an object about a SINGLE line and every column that ends higher
    // than that line has its reflection pushed down by twice the difference,
    // leaving a white crescent hugging the base. Frina, on exactly that: "there's
    // like 2 shadows some gap idfk fix it, no gap". Flush contact and a single
    // axis are mutually exclusive here: making the reflection touch a curved base
    // everywhere means its top edge must BE that curve, which is per column by
    // definition. Lifting the axis instead does not work either — a mirror moves
    // content by twice the lift, so hiding a 92px crescent showed the label.
    //
    // The shear this trades for is what "just some curved shape" was about, but
    // that complaint predates the shadow trim above: the axis then followed the
    // SHADOW's outline, a far deeper curve than the glass. With the shadow gone
    // the flip follows the base ellipse, which is what the shop's own images do
    // too — measured, their reflection also starts flush in every column, their
    // base is just flatter (6px of curve) because it was shot lower.
    for (let x = 0; x < w; x++) {
      for (let y = h - 1; y >= 0; y--) {
        if (lbl[y * w + x] >= 0) { colBottom[x] = y; break; }
      }
    }
  }

  wctx.putImageData(id, 0, 0);

  // Bounding box of the remaining (opaque) product. `solidMaxY` additionally
  // tracks the last row with VISIBLE ink in it. The bottle's anti-aliased base
  // keeps full alpha but blends to near-white, and at the reflection's ~18%
  // contact opacity those rows render as nothing — so mirroring about the
  // bounding box left a white sliver under the product (measured 5px on a
  // bottle, 11px on a bottle+tube pair). Alpha alone can't see this; ink can.
  let minX = w, minY = h, maxX = -1, maxY = -1, solidMaxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = d[i + 3];
      if (a > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (a >= 200 && Math.min(d[i], d[i + 1], d[i + 2]) < 200 && y > solidMaxY) solidMaxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  if (solidMaxY < 0) solidMaxY = maxY;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  // Nothing removed → the background wasn't white after all. A cutout is exempt:
  // it legitimately fills its own frame edge to edge.
  //
  // Measure the keying DIRECTLY instead of inferring it from the bounding box.
  // The old test ("the box still fills the frame, so nothing came off") is only
  // true for a padded source: a tight crop — which is what the ORIGINAL image
  // usually is, versus the letterboxed search-engine thumbnail — has the product
  // touching all four edges, so its box spans the frame even when the white-key
  // just removed a third of the pixels. That false bail dropped the slide to a
  // paid AI render with no mirror (Le Contesse Prosecco: 394x1254 source, 31.9%
  // keyed out, box 394x1254 → refused).
  if (!cutout && keyedOut < w * h * 0.02) return null;

  // Wide subjects (gift sets, boxes, bottle + glasses) fill the frame; a tall
  // bottle keeps the guides below; in between blends (studio-layout.ts). The
  // canvas grows with the source so a sharp photo keeps its detail.
  const geo = studioGeometry({ maxW: STUDIO_MAXW, top: STUDIO_TOP, base: STUDIO_BASE }, bw, bh);
  const SIZE = studioCanvasSize(bw, bh, geo);

  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Stand the bottle on FIXED GUIDES, the way the shop's designer does it in the
  // recording: two horizontal rules on the canvas, and every product is scaled so
  // its cap touches the top line and its base sits on the bottom one. Measured off
  // two live shop images with different aspect ratios (Monkey Shoulder 475x720,
  // Le Contesse 900x900) — the bottle lands within 1% of the same lines on both:
  //
  //            top of bottle   base of bottle
  //   Monkey        7.9%           95.1%
  //   Contesse      8.4%           94.1%
  //
  // That is what makes their catalogue read as a set. Centring the bottle+mirror
  // stack (what this did before) cannot reproduce it: the bottle's position then
  // depends on its own aspect ratio and on how long the mirror happens to be, so
  // no two products line up.
  //
  // Width is still a hard clamp — a squat bottle or a gift box would burst the
  // frame sideways at full guide height. When width wins, the product ends up
  // SHORTER than the guides and we bottom-align it, so the contact line stays put
  // even though the cap falls short of the top rule. A consistent floor matters
  // more than a consistent ceiling: the floor is where the mirror attaches.
  //
  // Wide subjects are the exception (Frina, Oct 2026): a gift set squeezed into
  // the bottle guides ended up a small island, so they get the frame-filling
  // geometry and sit a touch below centre instead (placeSubject).
  const place = placeSubject(bw, bh, SIZE, geo);
  const sc = place.sc;
  const th = Math.round(place.th);
  const targetW = Math.round(place.tw);
  const px = Math.round(place.px);
  const py = Math.round(place.py + place.th) - th;

  // Two separate lengths, and conflating them is what once kept the mirror
  // invisible:
  //
  //   reflOut — how far the flip is DRAWN. With the bottle standing on the base
  //             guide that is simply the gap left under it, so the reflection
  //             runs to the frame edge exactly as the shop's own images do.
  //   fadeH   — how fast it DECAYS, over REFL_LEN of the bottle's height.
  //
  // When the decay ran over the drawn length it always hit zero just before the
  // last row no matter how much room there was: shrink the space and the mirror
  // did not get shorter, it got steeper, and died within a few pixels.
  const reflOut = Math.max(0, SIZE - (py + th));
  const reflSrcH = Math.max(1, Math.round(reflOut / sc));
  const fadeH = Math.max(1, (th * STUDIO_REFL_LEN) / sc);
  // Tuck the reflection a couple of pixels under the base; the product is drawn
  // on top afterwards, so the overlap is hidden and no pale sliver survives.
  const tuck = Math.max(1, Math.round(SIZE * 0.004 / sc));
  // How far up the bottle the reflection starts, in source rows.
  const skip = Math.round(bh * STUDIO_REFL_SKIP);

  const rc = createCanvas(bw, bh + reflSrcH);
  const rctx = rc.getContext("2d");
  const rimg = rctx.createImageData(bw, bh + reflSrcH);
  const rd = rimg.data;

  // Flip each column about its own contact point — see colBottom above for why
  // a single axis cannot touch a curved base. A bottle standing beside its gift
  // tube also falls out of this for free: two objects, two floors, both flush.
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = y * w + x;
      const blob = blobOf[p];
      if (blob < 0) continue;
      // Only blobs sharing the product's floor reflect; anything hovering would
      // otherwise cast a mirror image into mid-air. That test asks where the
      // object ENDS, so it reads the lowest pixel; the flip asks where it TOUCHES.
      if (blobBase[blob] < solidMaxY - Math.round(bh * 0.25)) continue;
      const axis = colBottom[x];
      const k = axis - y; // height above this column's own contact point
      if (k < skip || k - skip >= reflSrcH) continue;
      const si = p * 4;
      if (d[si + 3] === 0) continue;
      // SKIP starts the reflection further up the bottle. The bottom of a base
      // often carries a lit rim or the glass punt catching studio light, and
      // mirroring that puts a bright blob right under the product. Skipped rows
      // land above the contact line, which is behind the product, so nothing is
      // lost from the frame — it just begins with cleaner glass.
      const dySrc = axis + (k - skip) - tuck; // where it lands, still in source rows
      const dy = dySrc - minY + 1;
      if (dy < 0 || dy >= bh + reflSrcH) continue;
      const di = (dy * bw + (x - minX)) * 4;
      // Nearer-the-floor rows are drawn last and win, which is what a reflection
      // does: the contact line is the strongest part of it.
      rd[di] = d[si];
      rd[di + 1] = d[si + 1];
      rd[di + 2] = d[si + 2];
      // Decay, not a linear wedge. Sampled off the shop's own Le Contesse image
      // (ink in the reflection against ink in the row it mirrors, as a fraction
      // of bottle height) the house curve is bright on contact and then drops
      // away fast, with a long faint tail:
      //
      //   below contact  0.1%  0.8%  1.6%  2.4%  4.1%  6.5%  8.1%
      //   opacity        .84   .58   .36   .33   .20   .07   .05
      //
      // A straight ramp cannot be both that strong on contact and that faint by
      // the middle: match the peak and the whole thing reads as a flat grey
      // wedge, match the middle and the contact line disappears. It IS an
      // exponential though — 0.88·e^(-u/0.03) sits within a few percent of every
      // sample above — and one decay constant replaces the old peak-plus-clamp
      // pair, so the frame edge no longer has any say in how the mirror looks.
      //
      // The window is what stops the frame edge SLICING the reflection. An
      // exponential never actually reaches zero, so at a longer REFL_LEN the
      // last drawn row still carried visible ink and the mirror ended on a hard
      // horizontal line across the bottom of the slide. In the shop's editor the
      // flipped layer simply runs off the canvas, which no one sees because it
      // is already faint there; here the canvas IS the output, so the tail has
      // to be taken to zero on purpose. It only bites when the decay has not
      // finished on its own — at the default REFL_LEN this changes nothing.
      const depth = dySrc - axis; // how far below this column's contact it landed
      const window = Math.max(0, 1 - depth / reflSrcH);
      rd[di + 3] = Math.round(
        d[si + 3] * STUDIO_REFL_OP * Math.exp(-depth / fadeH) * window,
      );
    }
  }
  rctx.putImageData(rimg, 0, 0);
  ctx.drawImage(rc, 0, 0, bw, bh + reflSrcH, px, py, targetW, Math.round((bh + reflSrcH) * sc));

  // The same soft fading contact shadow as the no-key composer, so EVERY studio
  // slide is grounded the same way whichever composer drew it. Width follows the
  // footprint: the widest opaque row in the bottom 3% of the product.
  {
    let footW = 0;
    for (let y = Math.max(minY, maxY - Math.round(bh * 0.03)); y <= maxY; y++) {
      let n = 0;
      for (let x = minX; x <= maxX; x++) if (d[(y * w + x) * 4 + 3] > 128) n++;
      if (n > footW) footW = n;
    }
    const footPx = Math.max(targetW * 0.35, Math.min(targetW, footW * sc));
    drawContactShadow(ctx, px + targetW / 2, py + th, footPx, th, SIZE);
  }

  // Product upright, over the tucked seam.
  ctx.drawImage(work, minX, minY, bw, bh, px, py, targetW, th);

  // DrinkBring badge: same size, same bottom-right place on every slide, even
  // when a frame-filling gift set reaches under it (client decision, Oct 2026;
  // it replaces the earlier "never overlap the product" corner dodge, which is
  // still available behind CATALOG_STUDIO_BADGE_DODGE=1).
  if (fs.existsSync(LOGO_PATH)) {
    drawBadge(ctx, await loadImage(LOGO_PATH), SIZE, SIZE, { avoidBusyCorner: STUDIO_BADGE_DODGE });
  }
  return canvas.toBuffer("image/png");
}

/**
 * Glossy-mirror scene, composited entirely in CODE (no AI, free, deterministic).
 *
 * Frina's brief: the scene slide should stand the product on a surface with a
 * real reflection under BOTH the bottle and its gift box. The old AI scene only
 * *asked* the model for "a subtle reflection", which it obeyed inconsistently —
 * that's why it looked like the effect was missing. This builds it ourselves:
 *   1. flood-key the white studio background to transparent (same precondition
 *      as composeCleanStudio: a product on a light background),
 *   2. stand the isolated product on a dark reflective floor,
 *   3. draw a vertically-flipped, gradient-faded copy below it.
 * Whatever is inside the source silhouette reflects together, so a bottle and
 * its gift box mirror as one — exactly what was asked for.
 *
 * Returns null when the source isn't a product-on-white (so the caller falls
 * back to the AI scene), matching composeCleanStudio's contract.
 */
async function composeGlossyScene(srcBuf: Buffer): Promise<Buffer | null> {
  const src = await loadImage(sanitizePngForCanvas(srcBuf));
  const w = src.width;
  const h = src.height;
  if (w < 200 || h < 200) return null;

  const work = createCanvas(w, h);
  const wctx = work.getContext("2d");
  wctx.drawImage(src, 0, 0);
  const id = wctx.getImageData(0, 0, w, h);
  const d = id.data;

  // Require a light background — can't isolate a product from a busy/coloured
  // scene. Same ≥3-of-4 near-white corners guard as the clean studio.
  const cornerWhite = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return d[i] >= 224 && d[i + 1] >= 224 && d[i + 2] >= 224;
  };
  const whiteCorners =
    [cornerWhite(0, 0), cornerWhite(w - 1, 0), cornerWhite(0, h - 1), cornerWhite(w - 1, h - 1)]
      .filter(Boolean).length;
  if (whiteCorners < 3) return null;

  // Flood near-white inward from the borders → transparent (alpha 0). Interior
  // white (a label, the box front) is kept because it isn't border-connected.
  const thr = 232;
  const near = (p: number) => {
    const i = p * 4;
    return d[i] >= thr && d[i + 1] >= thr && d[i + 2] >= thr;
  };
  const vis = new Uint8Array(w * h);
  const st: number[] = [];
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!vis[p] && near(p)) { vis[p] = 1; st.push(p); }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (st.length) {
    const p = st.pop() as number;
    d[p * 4 + 3] = 0;
    const x = p % w;
    const y = (p / w) | 0;
    if (x + 1 < w) { const q = p + 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (x - 1 >= 0) { const q = p - 1; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y + 1 < h) { const q = p + w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
    if (y - 1 >= 0) { const q = p - w; if (!vis[q] && near(q)) { vis[q] = 1; st.push(q); } }
  }

  // De-halo: pull down the alpha of light edge pixels so the anti-aliased white
  // fringe doesn't glow as a bright outline on the dark floor.
  const isClear = (p: number) => d[p * 4 + 3] === 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      if (d[i + 3] === 0) continue;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum < 220) continue;
      const edge =
        (x + 1 < w && isClear(p + 1)) || (x - 1 >= 0 && isClear(p - 1)) ||
        (y + 1 < h && isClear(p + w)) || (y - 1 >= 0 && isClear(p - w));
      if (edge) d[i + 3] = Math.round(d[i + 3] * Math.max(0, (245 - lum) / 25));
    }
  }
  wctx.putImageData(id, 0, 0);

  // Bounding box of the remaining (opaque) product.
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (bw >= w * 0.985 && bh >= h * 0.985) return null; // nothing removed → bg wasn't white

  const SIZE = 1254;
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");

  // Dark reflective floor.
  const bgGrad = ctx.createLinearGradient(0, 0, 0, SIZE);
  bgGrad.addColorStop(0, "#0e0b08");
  bgGrad.addColorStop(0.55, "#0b0806");
  bgGrad.addColorStop(1, "#050403");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const floorY = Math.round(SIZE * 0.63);
  const targetH0 = Math.round(SIZE * 0.52);
  const sc = targetH0 / bh;
  let targetW = Math.round(bw * sc);
  let th = targetH0;
  const maxW = Math.round(SIZE * 0.72);
  if (targetW > maxW) { const k = maxW / targetW; targetW = maxW; th = Math.round(targetH0 * k); }
  const px = Math.round((SIZE - targetW) / 2);
  const py = floorY - th;

  // Warm glow behind the product base.
  const glow = ctx.createRadialGradient(SIZE / 2, floorY - th * 0.35, 10, SIZE / 2, floorY - th * 0.35, SIZE * 0.5);
  glow.addColorStop(0, "rgba(74,48,22,0.30)");
  glow.addColorStop(1, "rgba(74,48,22,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Reflection: flip the product below the floor line and fade it out. Drawn
  // first so the upright product overlaps the seam cleanly.
  const reflH = Math.min(th, SIZE - floorY);
  const rc = createCanvas(targetW, reflH);
  const rctx = rc.getContext("2d");
  rctx.save();
  rctx.translate(0, reflH);
  rctx.scale(1, -1);
  rctx.imageSmoothingEnabled = true;
  rctx.imageSmoothingQuality = "high";
  rctx.drawImage(work, minX, minY, bw, bh, 0, reflH - th, targetW, th);
  rctx.restore();
  rctx.globalCompositeOperation = "destination-in";
  const fade = rctx.createLinearGradient(0, 0, 0, reflH);
  fade.addColorStop(0, `rgba(0,0,0,${SCENE_REFL_OP})`);
  fade.addColorStop(SCENE_REFL_LEN, "rgba(0,0,0,0)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  rctx.fillStyle = fade;
  rctx.fillRect(0, 0, targetW, reflH);
  ctx.drawImage(rc, px, floorY);

  // Soft contact shadow right under the base (radial ellipse — no blur filter).
  ctx.save();
  ctx.translate(SIZE / 2, floorY);
  ctx.scale(1, 0.13);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, targetW * 0.5);
  shadow.addColorStop(0, "rgba(0,0,0,0.6)");
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(0, 0, targetW * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Product upright.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(work, minX, minY, bw, bh, px, py, targetW, th);

  // Contact darkening across the seam: seats the base and hides a bright bottom
  // edge (white/frosted bottles read as a harsh line otherwise).
  const occ = ctx.createLinearGradient(0, floorY - 18, 0, floorY + 18);
  occ.addColorStop(0, "rgba(0,0,0,0)");
  occ.addColorStop(0.5, "rgba(0,0,0,0.34)");
  occ.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = occ;
  ctx.fillRect(px - 12, floorY - 18, targetW + 24, 36);

  // DrinkBring badge bottom-right (same size and gap as the other slides).
  if (fs.existsSync(LOGO_PATH)) {
    drawBadge(ctx, await loadImage(LOGO_PATH), SIZE, SIZE);
  }

  return canvas.toBuffer("image/png");
}

export type SlideLabel = "clean" | "scene" | "brand";

export type CatalogImagesResult = {
  ok: boolean;
  /** Final durable URLs (Supabase Storage). Length is 1–3; missing entries failed. */
  urls: string[];
  /** Durable URLs keyed by slide — for progressive/partial rendering. */
  slides: Partial<Record<SlideLabel, string>>;
  /** Per-image failure reasons. */
  warnings: string[];
  /** Source reference image found (for diagnostics). */
  sourceImage?: string;
  /** The rehosted reference URL used. Pass back as `sourceRef` to generate the
   *  remaining slides against the SAME source (consistency + skips re-search). */
  refUsed?: string;
  /** Slides that actually cost kie.ai money (scene always; clean when it fell
   *  back from the free code studio). The route meters exactly these. */
  paidSlides: SlideLabel[];
  /** Where the Марка slide came from (only when it was generated). "typed" =
   *  the name-in-a-font fallback card; the review panel then asks the team to
   *  upload the real logo. */
  brandSource?: BrandSlideSource;
  /** The brand label the Марка slide was keyed on (e.g. "Johnnie Walker"). */
  brandLabel?: string;
  error?: string;
};

/**
 * Slug-safe lowercase ASCII fragment for the Storage object key. The same
 * product name (re-clicked) reuses the same key + `upsert: true` so the URL is
 * stable and re-generations overwrite the old image (rehostImage adds a `?v=`
 * cache-buster so the operator sees the fresh result immediately).
 */
function keyFragment(name: string): string {
  const lower = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
  const slug =
    lower
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "product";
  // A wholly Cyrillic name leaves nothing but its digits behind — "Бира
  // Каменица 500 ml" slugs to "500-ml", and so does every other 500ml Bulgarian
  // beer, which would silently overwrite each other's images in storage.
  // (Seen live: the Kamenitza run wrote catalog/500-ml-clean.png.) A short hash
  // of the full name separates them. Only added when the slug kept no letters
  // at all, so every latin-named product keeps the key it already has.
  if (!/[a-z]/.test(slug)) {
    const h = createHash("sha1").update(name.trim()).digest("hex").slice(0, 6);
    return `${slug}-${h}`;
  }
  return slug;
}

/**
 * Generate some or all of a product's 3 slides. `opts.slides` limits which slides
 * to produce (default all three) so the UI can fetch the fast ones (clean + brand)
 * first and the slow AI scene after — `opts.sourceRef` (returned as `refUsed`)
 * lets the second call reuse the SAME source so the slides stay consistent and we
 * don't re-run the image search. Each slide is independent: one failing doesn't
 * block the others (operators can re-click "Регенерирай").
 */
/** True if the URL already points at our public Supabase Storage (so kie.ai can
 *  fetch it). Anything else handed in as a source must be re-hosted first. */
function isOwnStorageUrl(url: string): boolean {
  return url.includes("/storage/v1/object/public/");
}

/** Stable per-product object-key base. When the product isn't in CloudCart yet
 *  (productId null), key off the SKU/slug so a re-click overwrites the same files. */
export function catalogKeyBase(
  product: { name: string; sku?: string | null },
  productId?: number | null,
): string {
  const idPart = productId ?? product.sku ?? keyFragment(product.name.trim());
  return `catalog/${idPart}`;
}

/** Resolve a kie-fetchable source ref (a durable Supabase URL): reuse an
 *  own-storage ref as-is, re-host a pasted/foreign one, or search + rehost when
 *  none was given. kie's servers must be able to fetch whatever we pass as the
 *  scene reference, or the render fails with "Image fetch failed". */
async function resolveKieRef(
  product: { name: string; sku?: string | null; category?: string | null },
  sourceRef: string | undefined,
  keyBase: string,
  productId?: number | null,
): Promise<{ externalRef: string; refImageUrl: string } | { error: string }> {
  if (sourceRef) {
    const refImageUrl = isOwnStorageUrl(sourceRef)
      ? sourceRef
      : await rehostImage(sourceRef, `${keyBase}-ref`);
    return { externalRef: sourceRef, refImageUrl };
  }
  // NB: we deliberately do NOT translate the name to the English brand before
  // searching. Measured on „4 РОЗИ 1Л/40": the local Cyrillic name surfaces the
  // exact EU bottle Frina sells (Bulgarian/EU shops photograph it), whereas
  // "Four Roses" pulls US-market variants and ranking lands on Single Barrel.
  // The spirit-aware noun in sourceSearchQuery is what removes the wrong-category
  // pool (the „4 роси" flower shops), and it keeps the right product.
  // The detailed variant says WHY nothing was found (search blocked, SerpAPI out
  // of credits, photo check down, ...) so the operator sees an actionable reason.
  // Competitor-shop photos go first: free, the exact product, and reachable
  // from Vercel. No DB env (local demo) → the step is skipped, web search runs.
  const admin = getSupabaseAdminClient();
  const search = await findProductSourceImageDetailed(product.name.trim(), product.category, {
    firstSource: () =>
      competitorPhotoCandidates(
        { name: product.name.trim(), sku: product.sku ?? null, productId: productId ?? null },
        admin ? supabaseCompetitorPhotoDb(admin) : null,
      ),
  });
  const found = search.url;
  if (!found) {
    return { error: search.message ?? "Не намерих снимка. Постави линк към снимка или качи своя." };
  }
  return { externalRef: found, refImageUrl: await rehostImage(found, `${keyBase}-ref`) };
}

export async function generateProductImages(
  product: { name: string; sku?: string | null; category?: string | null },
  productId?: number | null,
  opts: { slides?: SlideLabel[]; sourceRef?: string } = {},
): Promise<CatalogImagesResult> {
  const name = product.name.trim();
  if (!name) return { ok: false, urls: [], slides: {}, warnings: [], paidSlides: [], error: "Липсва име на продукт." };

  const want = new Set<SlideLabel>(opts.slides ?? ["clean", "scene", "brand"]);
  const keyBase = catalogKeyBase(product, productId);

  // Source: reuse a ref handed in from an earlier partial call, or find + rehost.
  // The found source is the crisp Bing render (always fetchable); rehosting gives
  // a stable URL we reuse for the code clean-studio AND kie's scene reference.
  const ref = await resolveKieRef(product, opts.sourceRef, keyBase, productId);
  if ("error" in ref) {
    return { ok: false, urls: [], slides: {}, warnings: [], paidSlides: [], error: ref.error };
  }
  const { externalRef, refImageUrl } = ref;

  type SlideResult = { label: SlideLabel; url: string } | { label: SlideLabel; error: string };

  // Slides that actually spent kie.ai money (a successful generateImage call).
  const paid = new Set<SlideLabel>();
  let brandSource: BrandSlideSource | undefined;
  let brandLabel: string | undefined;

  // The lifestyle scene is the one slide where the model (not our code) places
  // the glass, so its badge is allowed to dodge the busier bottom corner. The
  // studio / brand slides keep the fixed bottom-right mark.
  const badgeTransform = (label: SlideLabel) =>
    label === "scene"
      ? (buf: Buffer) => stampDrinkBringBadge(buf, { avoidBusyCorner: SCENE_BADGE_DODGE })
      : stampDrinkBringBadge;

  // A kie.ai slide (fallback only now): generate from the reference, rehost, and
  // stamp the badge.
  const kieSlide = async (
    label: Exclude<SlideLabel, "brand">,
    prompt: string,
  ): Promise<SlideResult> => {
    const gen = await generateImage(prompt, { size: "1:1", refImageUrl });
    if ("error" in gen) return { label, error: gen.error };
    paid.add(label); // kie.ai billed one image
    const durable = await rehostImage(gen.url, `${keyBase}-${label}`, {
      transform: badgeTransform(label),
    });
    return { label, url: durable };
  };

  // An AI slide. Used for the lifestyle scene AND for the clean studio when the
  // free code white-key can't handle the source. CATALOG_AI_PROVIDER picks the
  // provider (src/lib/catalog-ai-provider.ts):
  //   "kie" (default since Oct 2026): straight to kie.ai, no OpenAI attempt. The
  //     OpenAI account has no credit, so trying it first only burned request time.
  //   "openai": gpt-image-2 primary (keeps the label/box faithful), kie.ai only as
  //     an automatic fallback. gpt-image-2 stamps the badge on upload; kie stamps
  //     it via rehost.
  const aiSlide = async (
    label: Exclude<SlideLabel, "brand">,
    prompt: string,
  ): Promise<SlideResult> => {
    if (catalogAiProvider() === "kie") return kieSlide(label, prompt);
    const g = await generateImageFromRef(prompt, `${keyBase}-${label}`, refImageUrl, {
      transform: badgeTransform(label),
    });
    if ("url" in g) {
      paid.add(label); // gpt-image-2 billed one image (~= kie's per-image cost)
      return { label, url: g.url };
    }
    console.warn(`${label} via gpt-image-2 failed (${g.error}); falling back to kie`);
    return kieSlide(label, prompt);
  };

  // Clean studio: code white-key by default (free + instant), with automatic
  // fall-back to an AI studio render when the source isn't a bottle-on-white.
  const cleanSlide = async (): Promise<SlideResult> => {
    if (CLEAN_STUDIO_MODE === "code") {
      try {
        const res = await fetch(refImageUrl);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          // Prefer the no-key composer: it keeps clear glass intact and grounds the
          // bottle with a contact shadow. It self-rejects non-white sources (returns
          // null), so fall back to the flood-fill composer, then to an AI render.
          const composed = (await composeStudioNoKey(buf)) ?? (await composeCleanStudio(buf));
          if (composed) {
            const url = await uploadImageBuffer(composed, `${keyBase}-clean`);
            if (url) return { label: "clean", url };
          }
        }
      } catch (e) {
        console.warn(`clean studio (code) failed, falling back to AI: ${(e as Error).message}`);
      }
      // composeCleanStudio returned null (busy source) or upload failed → AI.
    }
    return aiSlide("clean", CLEAN_PROMPT);
  };

  const brandSlide = async (): Promise<SlideResult> => {
    // Pass the resolved bottle photo so the brand slide can lift the REAL brand
    // mark off the label when no standalone logo exists (the norm for wineries).
    // Keyed per product (`${keyBase}-brand`): the brand slide is resolved fresh
    // for THIS product and never reused across a brand's variants.
    const b = await generateBrandSlide(name, `${keyBase}-brand`, refImageUrl);
    if ("url" in b) {
      if (b.paid) paid.add("brand"); // gpt-image-2 brand-mark extraction billed one render
      brandSource = b.source;
      brandLabel = b.brand;
      return { label: "brand", url: b.url };
    }
    return { label: "brand", error: b.error };
  };

  // Scene: glossy-mirror compositor by default (free + instant + guaranteed
  // reflection on bottle AND box), with automatic fall-back to the AI lifestyle
  // scene when the source isn't a product-on-white. Mirrors the cleanSlide shape.
  const sceneSlide = async (): Promise<SlideResult> => {
    if (SCENE_MODE === "glossy") {
      try {
        const res = await fetch(refImageUrl);
        if (res.ok) {
          const composed = await composeGlossyScene(Buffer.from(await res.arrayBuffer()));
          if (composed) {
            const url = await uploadImageBuffer(composed, `${keyBase}-scene`);
            if (url) return { label: "scene", url }; // free: not added to `paid`
          }
        }
      } catch (e) {
        console.warn(`glossy scene (code) failed, falling back to AI: ${(e as Error).message}`);
      }
      // composeGlossyScene returned null (source not on white) or upload failed → AI.
    }
    return aiSlide("scene", buildScenePrompt(pickScene(product.category)));
  };

  // Run only the requested slides, concurrently.
  const jobs: Array<Promise<SlideResult>> = [];
  if (want.has("clean")) jobs.push(cleanSlide());
  if (want.has("scene")) jobs.push(sceneSlide());
  if (want.has("brand")) jobs.push(brandSlide());
  const settled = await Promise.all(jobs);

  const urls: string[] = [];
  const slides: Partial<Record<SlideLabel, string>> = {};
  const warnings: string[] = [];
  for (const r of settled) {
    if ("url" in r) {
      urls.push(r.url);
      slides[r.label] = r.url;
    } else {
      warnings.push(`${r.label}: ${r.error}`);
    }
  }

  return {
    ok: urls.length > 0,
    urls,
    slides,
    warnings,
    sourceImage: externalRef,
    refUsed: refImageUrl,
    paidSlides: [...paid],
    ...(brandSource ? { brandSource } : {}),
    ...(brandLabel ? { brandLabel } : {}),
    // Surface the real per-slide reasons (e.g. kie "Image fetch failed") so the
    // operator can act, instead of a blind generic message.
    error:
      urls.length === 0
        ? `Снимките не успяха да се генерират.${warnings.length ? ` (${warnings.join("; ")})` : ""}`
        : undefined,
  };
}

/* ---------------------------------------------------------------------------
   Async scene slide.

   The lifestyle scene is a multi-minute kie.ai render — too long to hold one
   request open when kie is loaded. The UI calls `submitCatalogScene` once, then
   polls `pollCatalogScene` until it's ready. The fast clean + brand slides still
   go through generateProductImages synchronously.
--------------------------------------------------------------------------- */

/** Kick off the scene render: resolve a fetchable source, submit the kie job,
 *  and return its id immediately (no waiting). `refUsed` lets a re-poll reuse the
 *  same source; `sourceImage` is the original, for diagnostics. */
export async function submitCatalogScene(
  product: { name: string; sku?: string | null; category?: string | null },
  productId: number | null,
  sourceRef?: string,
): Promise<{ ok: true; taskId: string; refUsed: string; sourceImage: string } | { ok: false; error: string }> {
  const name = product.name.trim();
  if (!name) return { ok: false, error: "Липсва име на продукт." };
  const keyBase = catalogKeyBase(product, productId);
  const ref = await resolveKieRef(product, sourceRef, keyBase, productId);
  if ("error" in ref) return { ok: false, error: ref.error };

  // Glossy scene is deterministic and fast — compose it right here and hand back
  // a sentinel `ready:<url>` "task" so the client's existing submit→poll loop
  // resolves on the first poll with no kie render (and no charge). Falls through
  // to the kie job when the source isn't a product-on-white.
  if (SCENE_MODE === "glossy") {
    try {
      const res = await fetch(ref.refImageUrl);
      if (res.ok) {
        const composed = await composeGlossyScene(Buffer.from(await res.arrayBuffer()));
        if (composed) {
          const url = await uploadImageBuffer(composed, `${keyBase}-scene`);
          if (url) {
            return { ok: true, taskId: `ready:${url}`, refUsed: ref.refImageUrl, sourceImage: ref.externalRef };
          }
        }
      }
    } catch (e) {
      console.warn(`glossy scene (code) failed, falling back to kie: ${(e as Error).message}`);
    }
  }

  const sub = await submitKieJob(buildScenePrompt(pickScene(product.category)), {
    size: "1:1",
    refImageUrl: ref.refImageUrl,
  });
  if ("error" in sub) return { ok: false, error: sub.error };
  return { ok: true, taskId: sub.taskId, refUsed: ref.refImageUrl, sourceImage: ref.externalRef };
}

/** Poll the scene render once. When kie is done, the result is badged and
 *  re-hosted to durable storage and the final url returned; otherwise `pending`. */
export async function pollCatalogScene(
  product: { name: string; sku?: string | null },
  productId: number | null,
  taskId: string,
): Promise<
  | { ok: true; status: "pending" }
  | { ok: true; status: "ready"; url: string; paid: boolean }
  | { ok: false; error: string }
> {
  // Glossy scenes are composed synchronously in submitCatalogScene and returned
  // as a `ready:<url>` sentinel — no kie poll, and free (paid:false).
  if (taskId.startsWith("ready:")) {
    return { ok: true, status: "ready", url: taskId.slice("ready:".length), paid: false };
  }
  const r = await pollKieJob(taskId);
  if ("pending" in r) return { ok: true, status: "pending" };
  if ("error" in r) return { ok: false, error: r.error };
  const keyBase = catalogKeyBase(product, productId);
  // Same badge as the synchronous scene path (aiSlide/kieSlide), so moving the
  // review screen onto this async path changes nothing visible: the client's rule
  // since Oct 2026 is the same logo, same size, same bottom-right place on every
  // slide (corner dodging only with CATALOG_SCENE_BADGE_DODGE=1).
  const url = await rehostImage(r.url, `${keyBase}-scene`, {
    transform: (buf: Buffer) => stampDrinkBringBadge(buf, { avoidBusyCorner: SCENE_BADGE_DODGE }),
  });
  return { ok: true, status: "ready", url, paid: true };
}
