/**
 * Image generation for social creatives and blog hero images.
 *
 * Two engines. Which one an area uses is picked by src/lib/image-ai-provider.ts
 * (default kie.ai since Oct 2026, the OpenAI account has no credit):
 *   - generateImage / generateImageViaKie → kie.ai gpt4o-image (submit/poll,
 *     bounded under the 300s serverless cap). The default for the blog hero +
 *     cover, social posts and catalog slides. Takes real product photos as
 *     reference images (filesUrl) so actual DrinkBring bottles appear.
 *   - generateBlogHeroImage / generateBlogHeroImageWithRefs / generateImageFromRef
 *     → OpenAI gpt-image-2 (b64 → Supabase Storage). Used only when an area is
 *     switched to "openai" (IMAGE_AI_PROVIDER / <AREA>_AI_PROVIDER).
 *
 * Both return ImageGenResult = { url } | { error }. Callers use rehostImage() to
 * turn any temporary URL into a durable Supabase Storage URL.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const KIE_BASE = "https://api.kie.ai/api/v1/gpt4o-image";

const MEDIA_BUCKET = "media";

// Cluster → scene for in-article BODY hero (bright, selection-forward)
const CLUSTER_SCENE: Record<string, string> = {
  уиски: "four different whisky bottles arranged on a pale grey marble surface, one crystal lowball glass with golden amber liquid and a large ice sphere in the foreground",
  "уискита": "four different whisky bottles arranged on a pale grey marble surface, one crystal lowball glass with golden amber liquid and a large ice sphere in the foreground",
  вино: "three premium wine bottles (red, white, rosé) on a slate surface, two crystal wine glasses, scattered grapes and a corkscrew",
  "вина": "three premium wine bottles (red, white, rosé) on a slate surface, two crystal wine glasses, scattered grapes and a corkscrew",
  джин: "three artisan gin bottles surrounded by fresh botanicals — juniper berries, citrus wheels, rosemary — with a crystal copa glass filled with ice",
  водка: "three premium vodka bottles on a frosted glass surface with crystal shot glasses and crushed ice, clean and bright",
  ром: "aged rum bottles with a wooden sugar-cane prop and a crystal old-fashioned glass, tropical warmth",
  бира: "craft beer bottles and a pint glass with a thick foam head, malt grains and hops scattered on a wooden surface",
  шампанско: "two champagne bottles with flute glasses catching golden bubbles, celebration confetti, bright and festive",
  коняк: "cognac snifters and a decanter on a leather writing desk, warm amber tones",
};

const GIFT_KEYWORDS = ["подарък", "подаръци", "gift", "presents", "повод", "празник"];

function isGiftArticle(title: string): boolean {
  const lower = title.toLowerCase();
  return GIFT_KEYWORDS.some((kw) => lower.includes(kw));
}

// Cluster → garnish & glassware hint for recipe scenes. Rough but enough to
// keep the model on theme (e.g. mint+lime for rum, citrus+juniper for gin).
const CLUSTER_GARNISH: Record<string, string> = {
  джин: "garnished with a cucumber slice, a lemon twist and fresh juniper berries or basil",
  уиски: "garnished with an orange peel and a large clear ice sphere or cube",
  "уискита": "garnished with an orange peel and a large clear ice sphere or cube",
  ром: "garnished with a lime wheel and a fresh mint sprig",
  водка: "garnished with a lemon twist or a chilled olive on a pick",
  текила: "garnished with a lime wedge and a salt-rimmed glass",
  коняк: "garnished with an orange peel and a single large ice cube",
  шампанско: "garnished with a fresh raspberry or a citrus twist",
  вино: "served clean, no heavy garnish, condensation beading on the glass",
};

export type BlogImagePromptOpts = {
  postType?: "recipe" | "roundup" | "guide" | string | null;
  /** Free-text glass hint pulled from the recipe block, e.g. „coupe", „rocks". */
  recipeGlass?: string | null;
  /** Cocktail name, when known — helps the model centre on the drink. */
  recipeName?: string | null;
};

function recipeScene(
  cluster: string | null,
  recipeGlass: string | null | undefined,
  recipeName: string | null | undefined,
): string {
  const garnish =
    (cluster && CLUSTER_GARNISH[cluster.toLowerCase()]) ??
    "garnished tastefully on the rim with seasonal fresh elements";
  const glass = recipeGlass?.trim()
    ? `a chilled ${recipeGlass.trim()} glass`
    : "a chilled crystal cocktail glass appropriate to the drink";
  const named = recipeName?.trim() ? ` (a "${recipeName.trim()}")` : "";
  return (
    `Subject: a single freshly-mixed cocktail${named} in ${glass}, ` +
    `${garnish}, fine condensation on the glass, a clean pour with no spill. ` +
    `Place it slightly right of centre on a warm walnut bar surface. ` +
    `Background: softly out-of-focus bar setting with one spirits bottle (the base spirit) ` +
    `partly visible, plus a few of the actual ingredients (citrus peel, herbs, berries) scattered around the base of the glass.`
  );
}

/**
 * Build a prompt for the in-article BODY HERO image.
 * For recipe posts the subject is the finished cocktail; for roundup/guide
 * posts it's a selection of bottles. When `hasRefs` is true (real product
 * photos supplied), the bottles in the scene are anchored to those references.
 */
export function buildBlogHeroPrompt(
  title: string,
  cluster: string | null,
  hasRefs = false,
  opts: BlogImagePromptOpts = {},
): string {
  if (opts.postType === "recipe") {
    const scene = recipeScene(cluster, opts.recipeGlass, opts.recipeName);
    const refLine = hasRefs
      ? `If a bottle is visible in the background, match the label and shape of the reference product image of the base spirit. `
      : "";
    return (
      `Premium editorial cocktail photograph for a drinks magazine recipe: "${title}". ` +
      scene +
      ` ` +
      refLine +
      `Lighting: bright soft-box natural light from the left, glowing highlights through the liquid, even exposure, soft shadows — ` +
      `BRIGHT and airy, not dark or moody. ` +
      `Colour palette: warm gold, honey amber, fresh greens and citrus, soft whites — appetising and inviting. ` +
      `Camera: 85mm equivalent, f/2.8, shallow depth of field on the glass; the cocktail is the hero, never a bottle. ` +
      `Style: premium cocktail editorial photography, magazine quality. ` +
      `Absolutely no text, no labels added by AI, no watermarks, no people, no faces, no hands.`
    );
  }
  const scene =
    (cluster && CLUSTER_SCENE[cluster.toLowerCase()]) ??
    "four premium spirits bottles arranged on a light marble surface with elegant glassware";

  const bottleInstruction = hasRefs
    ? `Feature the exact bottles shown in the reference product images — render their labels, shapes, and colours faithfully as the main subjects. `
    : `Scene: ${scene}. `;

  return (
    `Premium editorial photograph for a drinks magazine article: "${title}". ` +
    bottleInstruction +
    `Arrange the bottles on a pale grey marble surface with one crystal lowball glass with golden amber liquid. ` +
    `Lighting: bright soft-box natural light from the left, even exposure, soft shadows — ` +
    `the image is BRIGHT and airy, not dark or moody. ` +
    `Colour palette: warm gold, honey amber, soft whites, pale grey — rich but bright. ` +
    `Camera: 85mm equivalent, f/2.8, shallow depth of field on the nearest bottle. ` +
    `Style: premium lifestyle photography, airy editorial aesthetic like a Harrods catalogue. ` +
    `Absolutely no text, no labels added by AI, no watermarks, no people, no faces.`
  );
}

/**
 * Build a prompt for the listing THUMBNAIL / COVER image.
 * Gift-scene when article is gift-related; otherwise branded editorial.
 * When `hasRefs` is true, instructs the model to feature the exact product bottles.
 * Produces a CLEAN photographic plate — no baked text, no logo. The title and the
 * DrinkBring badge are composited afterwards by lib/blog-cover with a real font,
 * so we keep full typographic control. We ask the model to keep the lower-left
 * uncluttered to leave room for that overlay.
 */
const CLEAN_PLATE =
  `Composition: place the main subject on the RIGHT side of the frame and keep the ` +
  `LEFT THIRD a calm, clean, softly-lit empty area (simple darker background, no objects, ` +
  `gentle shadow) reserved for a title overlay. ` +
  `Absolutely no text, no letters, no words, no captions, no logos, no watermarks, no people. `;
export function buildBlogThumbnailPrompt(
  title: string,
  cluster: string | null,
  hasRefs = false,
  opts: BlogImagePromptOpts = {},
): string {
  if (opts.postType === "recipe") {
    const scene = recipeScene(cluster, opts.recipeGlass, opts.recipeName);
    const refLine = hasRefs
      ? `If a bottle is visible in the background, match the label of the reference product image of the base spirit. `
      : "";
    return (
      `Eye-catching thumbnail photograph for a premium drinks blog cocktail recipe: "${title}". ` +
      scene +
      ` ` +
      refLine +
      `Lighting: warm golden-hour side light, glowing highlights through the cocktail, rich but bright. ` +
      `Colour palette: deep amber or fresh herbal green (matching the drink), warm gold, rich walnut, inviting. ` +
      CLEAN_PLATE +
      `Style: magazine cover quality cocktail editorial — the drink is the hero, never a bottle.`
    );
  }
  const bottleInstruction = hasRefs
    ? `Feature the exact bottles shown in the reference product images — render their labels, shapes, and colours faithfully. `
    : "";

  if (isGiftArticle(title)) {
    const spirit = cluster ?? "spirits";
    const scene = hasRefs
      ? `one of the reference bottles standing in an open luxury gift box lined with gold tissue paper`
      : `a premium ${spirit} bottle standing in an open luxury gift box lined with gold tissue paper`;
    return (
      `Luxury lifestyle photograph for a premium drinks shop blog thumbnail. ` +
      bottleInstruction +
      `Scene: ${scene}, a satin ribbon and bow wrapped around the box, a small gift tag on the bottle neck. ` +
      `A crystal lowball glass with amber liquid sits beside the box on a warm walnut table. ` +
      `Scattered around: kraft gift wrap, dried orange slices, cinnamon sticks. ` +
      `Lighting: bright warm overhead soft-box (5000K), even and inviting, BRIGHT and warm, not dark. ` +
      `Colour palette: rich gold, warm honey, deep walnut, ivory, festive and premium. ` +
      CLEAN_PLATE +
      `Style: premium e-commerce editorial, Harrods food & drink catalogue quality.`
    );
  }
  const scene =
    (cluster && CLUSTER_SCENE[cluster.toLowerCase()]) ??
    "premium spirits bottles on a warm walnut surface with elegant glassware";
  return (
    `Eye-catching thumbnail photograph for a premium drinks blog article: "${title}". ` +
    bottleInstruction +
    `Scene: ${scene}. ` +
    `Lighting: warm golden-hour side light, glowing highlights on glass, rich but bright. ` +
    `Colour palette: deep amber, warm gold, rich walnut, inviting and vibrant. ` +
    CLEAN_PLATE +
    `Style: magazine cover quality.`
  );
}

const STYLE =
  " Cinematic studio lighting, rich shadows, editorial drinks photography," +
  " premium brand aesthetic, high detail, photorealistic, no text, no watermark, no logo.";

export type ImageGenResult = { url: string } | { error: string };

/**
 * Options shared by the blog-image generators.
 * `transform` runs on the freshly-generated PNG bytes BEFORE upload — used to
 * composite the title + logo onto the cover (see lib/blog-cover). It is fail-soft:
 * if it throws we upload the untouched plate rather than lose a paid generation.
 */
export type BlogImageOpts = { transform?: (buf: Buffer) => Promise<Buffer> };

/**
 * Generate a blog hero image via OpenAI gpt-image-1 and upload directly to
 * Supabase Storage, returning a durable public URL. No temporary URLs — the
 * b64 response is written straight to storage and never touches the client.
 *
 * `storageKey` is the object path without extension, e.g. "blog/42/hero".
 */
export async function generateBlogHeroImage(
  prompt: string,
  storageKey: string,
  opts: BlogImageOpts = {},
): Promise<ImageGenResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { error: "OPENAI_API_KEY not configured" };

  let b64: string;
  try {
    const res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-image-2",
        prompt,
        size: "1536x1024",
        quality: "high",
        n: 1,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      return { error: `OpenAI ${res.status}: ${err?.error?.message ?? "unknown error"}` };
    }
    const data = (await res.json()) as { data?: Array<{ b64_json?: string }> };
    b64 = data?.data?.[0]?.b64_json ?? "";
    if (!b64) return { error: "OpenAI returned no image data" };
  } catch (e) {
    return { error: `OpenAI request failed: ${(e as Error).message}` };
  }

  let buf = Buffer.from(b64, "base64");
  if (opts.transform) buf = Buffer.from(await opts.transform(buf).catch(() => buf));

  const sb = getSupabaseAdminClient();
  if (!sb) {
    // No storage — shouldn't happen in prod but fail-soft with a data URL
    return { url: `data:image/png;base64,${buf.toString("base64")}` };
  }

  const key = `${storageKey}.png`;
  const { error: upErr } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, buf, { contentType: "image/png", upsert: true });
  if (upErr) return { error: `Storage upload failed: ${upErr.message}` };

  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return { url: `${publicUrl}?v=${Date.now()}` };
}

/**
 * Generate a blog image using real product photos as reference images.
 * Calls the gpt-image-2 /edits endpoint (multipart/form-data) so the actual
 * DrinkBring bottle labels and shapes appear in the composition.
 * Falls back to the text-only generations endpoint if references fail to load.
 */
export async function generateBlogHeroImageWithRefs(
  prompt: string,
  storageKey: string,
  referenceImageUrls: string[],
  opts: BlogImageOpts = {},
): Promise<ImageGenResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { error: "OPENAI_API_KEY not configured" };

  // Fetch reference product images; skip any that fail
  const imageFiles: File[] = [];
  for (const url of referenceImageUrls.slice(0, 4)) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const ct = res.headers.get("content-type") ?? "image/jpeg";
      const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
      imageFiles.push(new File([buf], `ref.${ext}`, { type: ct.split(";")[0] }));
    } catch {
      // skip unloadable references
    }
  }

  // If we couldn't load any references, fall back to text-only generation
  if (imageFiles.length === 0) {
    return generateBlogHeroImage(prompt, storageKey, opts);
  }

  const formData = new FormData();
  for (const file of imageFiles) {
    formData.append("image[]", file);
  }
  formData.append("prompt", prompt);
  formData.append("model", "gpt-image-2");
  formData.append("size", "1536x1024");
  formData.append("quality", "high");
  formData.append("n", "1");

  let b64: string;
  try {
    const res = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      console.warn(`gpt-image-2 edits failed (${res.status}): ${err?.error?.message} — falling back to generations`);
      return generateBlogHeroImage(prompt, storageKey, opts);
    }
    const data = (await res.json()) as { data?: Array<{ b64_json?: string }> };
    b64 = data?.data?.[0]?.b64_json ?? "";
    if (!b64) return generateBlogHeroImage(prompt, storageKey, opts);
  } catch (e) {
    console.warn(`gpt-image-2 edits threw: ${(e as Error).message} — falling back`);
    return generateBlogHeroImage(prompt, storageKey, opts);
  }

  let buf = Buffer.from(b64, "base64");
  if (opts.transform) buf = Buffer.from(await opts.transform(buf).catch(() => buf));

  const sb = getSupabaseAdminClient();
  if (!sb) return { url: `data:image/png;base64,${buf.toString("base64")}` };

  const key = `${storageKey}.png`;
  const { error: upErr } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, buf, { contentType: "image/png", upsert: true });
  if (upErr) return { error: `Storage upload failed: ${upErr.message}` };

  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return { url: `${publicUrl}?v=${Date.now()}` };
}

/**
 * Catalog image via OpenAI gpt-image-2 /edits (square 1:1), rendered FROM the
 * product's reference bottle photo. Uploads straight to durable Storage and
 * returns its public URL. Used for both the lifestyle SCENE and the clean STUDIO
 * slide (whatever the prompt asks for).
 *
 * This is the replacement for kie.ai's gpt4o-image on those slides: kie's
 * reseller endpoint intermittently rejects jobs under load ("server busy, queue
 * N, try again later") and renders slowly, which is what kept image generation
 * failing (scene, and the clean fallback). gpt-image-2 keeps the label + box
 * artwork faithful and is far more reliable; "medium" quality renders in
 * ~60-90s (well under the serverless cap) at high fidelity. Returns {error} on
 * any failure (it deliberately does NOT fall back to a text-only render — an
 * image without the real bottle is useless) so the caller can fall back to kie.
 */
export async function generateImageFromRef(
  prompt: string,
  storageKey: string,
  refImageUrl: string,
  opts: BlogImageOpts = {},
): Promise<ImageGenResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { error: "OPENAI_API_KEY not configured" };

  // The reference bottle photo (a durable Supabase URL by this point) becomes
  // the /edits input, so the real label/shape carry into the scene.
  let refFile: File;
  try {
    const res = await fetch(refImageUrl);
    if (!res.ok) return { error: `scene ref fetch failed (HTTP ${res.status})` };
    const buf = await res.arrayBuffer();
    const ct = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
    const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
    refFile = new File([buf], `ref.${ext}`, { type: ct });
  } catch (e) {
    return { error: `scene ref fetch error: ${(e as Error).message}` };
  }

  // Quality is TIERED, not pinned. "low" used to be hardcoded because a hard 60s
  // socket cutoff on the operator's home connection killed every "medium" render
  // mid-flight (undici "SocketError: other side closed" at exactly 60.1s). But
  // that is one machine's network, and pinning low shipped soft slides to
  // PRODUCTION too — worse, low is where gpt-image-2 starts rewriting the small
  // print on a label ("SYRAH - GRENACHE NOIR" came back as "VIRAVI-GRIAVORI-VIRI").
  //
  // So: ask for the better tier first and fall back to low if the connection
  // can't hold it. Vercel keeps the good render; the operator's box degrades by
  // itself after one wasted minute instead of degrading everyone forever.
  // Override with CATALOG_IMAGE_QUALITY=low to skip the doomed first attempt.
  const preferred = (process.env.CATALOG_IMAGE_QUALITY ?? "medium").toLowerCase();
  const tiers = preferred === "low" ? ["low"] : [preferred, "low"];

  let b64 = "";
  let lastError = "";
  for (const quality of tiers) {
    // Rebuild per attempt: a consumed FormData body cannot be re-sent.
    const fd = new FormData();
    fd.append("image[]", refFile);
    fd.append("prompt", prompt);
    fd.append("model", "gpt-image-2");
    fd.append("size", "1024x1024");
    fd.append("quality", quality);
    fd.append("n", "1");
    try {
      const res = await fetch("https://api.openai.com/v1/images/edits", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        lastError = `gpt-image-2 ${res.status}: ${err?.error?.message ?? "unknown error"}`;
        // A 4xx is about the request, not the link — retrying cheaper won't help.
        if (res.status >= 400 && res.status < 500) return { error: lastError };
        continue;
      }
      const data = (await res.json()) as { data?: Array<{ b64_json?: string }> };
      b64 = data?.data?.[0]?.b64_json ?? "";
      if (b64) break;
      lastError = "gpt-image-2 returned no image data";
    } catch (e) {
      lastError = `gpt-image-2 request failed: ${(e as Error).message}`;
      console.warn(`gpt-image-2 ${quality} render failed (${lastError}); trying a cheaper tier`);
    }
  }
  if (!b64) return { error: lastError || "gpt-image-2 returned no image data" };

  let buf = Buffer.from(b64, "base64");
  if (opts.transform) buf = Buffer.from(await opts.transform(buf).catch(() => buf));

  const sb = getSupabaseAdminClient();
  if (!sb) return { url: `data:image/png;base64,${buf.toString("base64")}` };
  const key = `${storageKey}.png`;
  const { error: upErr } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, buf, { contentType: "image/png", upsert: true });
  if (upErr) return { error: `Storage upload failed: ${upErr.message}` };
  const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  return { url: `${publicUrl}?v=${Date.now()}` };
}

/**
 * Use GPT-4o-mini to extract the main brand/product names mentioned in a blog
 * article. Returns up to 5 names, e.g. ["Glenfiddich 15", "Aberlour 12"].
 */
export async function extractBlogProducts(html: string): Promise<string[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return [];
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 4000);
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "user",
            content:
              `Extract the 3–5 most prominent specific alcoholic drink brand or product names ` +
              `mentioned in this article. Include the main brand name and key descriptor (e.g. "Glenfiddich 15", "Jameson Original"). ` +
              `Return ONLY a JSON array of strings, nothing else. If no specific products are mentioned return []. Article:\n\n${text}`,
          },
        ],
        max_tokens: 150,
        temperature: 0,
      }),
    });
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = data?.choices?.[0]?.message?.content?.trim() ?? "[]";
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return [];
    return JSON.parse(match[0]) as string[];
  } catch {
    return [];
  }
}

/**
 * Look up catalog product image URLs in Supabase for the given product names.
 * Uses the first word of each name (the brand) for a case-insensitive match.
 * If fewer than 2 products are found, backfills with random cluster-matching products.
 */
export async function findCatalogProductImages(
  productNames: string[],
  cluster: string | null,
): Promise<string[]> {
  const sb = getSupabaseAdminClient();
  if (!sb) return [];

  const images: string[] = [];

  type ProductRow = { image: string | null };

  for (const name of productNames.slice(0, 4)) {
    // Match MOST-SPECIFIC first so a distinctive product never falls through to a
    // different one that merely shares its first word: "Monkey 47 Gin" must hit
    // "Monkey 47" (gin), NOT "Monkey Shoulder" (whisky). The bare first-word brand
    // is ambiguous, so it's only the last resort — reached only when nothing more
    // specific exists. order("name") keeps the pick deterministic, not arbitrary.
    const tokens = name.trim().split(/\s+/).filter(Boolean);
    const terms = [name.trim(), tokens.slice(0, 2).join(" "), tokens[0]]
      .map((t) => t.trim())
      .filter((t, i, a) => t.length > 1 && a.indexOf(t) === i);
    let picked: string | null = null;
    for (const term of terms) {
      const { data } = await (sb
        .from("products")
        .select("image")
        .not("image", "is", null)
        .ilike("name", `%${term}%`)
        .order("name", { ascending: true })
        .limit(1)
        .maybeSingle() as unknown as Promise<{ data: ProductRow | null }>);
      if (data?.image) {
        picked = data.image;
        break;
      }
    }
    if (picked && !images.includes(picked)) images.push(picked);
  }

  // Back-fill up to 3 images from the cluster if we didn't find named products
  if (images.length < 2 && cluster) {
    const { data } = await (sb
      .from("products")
      .select("image")
      .not("image", "is", null)
      .ilike("category", `%${cluster.slice(0, 4)}%`)
      .limit(6) as unknown as Promise<{ data: ProductRow[] | null }>);
    for (const p of data ?? []) {
      if (p.image && !images.includes(p.image) && images.length < 3) {
        images.push(p.image);
      }
    }
  }

  return images;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function buildPrompt(productName: string | null, caption: string | null): string {
  const subject = productName
    ? `Premium product marketing photo of ${productName}.`
    : "Premium alcohol product marketing photo.";
  const theme = caption ? ` Theme: ${caption.replace(/\s+/g, " ").trim().slice(0, 300)}.` : "";
  return subject + theme + STYLE;
}

// One poll every 5s. kie.ai gpt4o-image typically finishes in 30–90s.
const KIE_POLL_MS = 5000;

/** kie.ai gpt4o-image options. `size` is an aspect ratio ("1:1", "3:2", "2:3").
 *  Reference photos go in `refImageUrls` (several) or `refImageUrl` (one). */
export type KieImageOpts = { size?: string; refImageUrl?: string; refImageUrls?: string[] };

/** gpt4o-image accepts up to 5 reference images; we never send more than 4. */
const KIE_MAX_REFS = 4;

/** The deduped reference list sent as `filesUrl` (empty = text-only render). */
export function kieFiles(opts: KieImageOpts): string[] {
  const all = [...(opts.refImageUrls ?? []), ...(opts.refImageUrl ? [opts.refImageUrl] : [])];
  return all.filter((u, i) => Boolean(u) && all.indexOf(u) === i).slice(0, KIE_MAX_REFS);
}

/**
 * Submit a prompt and poll until the image is ready, or until `deadline`
 * (epoch ms) passes. The deadline is shared across the submit + a possible
 * retry (see generateImage) so the whole call is bounded under the 300s
 * serverless cap no matter how many transient failures occur. Returns
 * {url} or {error}.
 */
async function kieAttempt(
  prompt: string,
  opts: KieImageOpts,
  key: string,
  deadline: number,
): Promise<ImageGenResult> {
  const payload: Record<string, unknown> = {
    size: opts.size ?? "3:2",
    nVariants: 1,
    prompt,
  };
  const files = kieFiles(opts);
  if (files.length) payload.filesUrl = files;

  let taskId = "";
  try {
    const res = await fetch(`${KIE_BASE}/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    // Read as text first: kie signals some failures with HTTP 200 + a non-200
    // `code` (and a human `msg`) in the body, so a bare "HTTP 200" hides the real
    // reason (rate limit, blocked IP, bad ref image…). Surface code+msg instead.
    const bodyText = await res.text();
    let json: { code?: number; msg?: string; data?: { taskId?: string } } = {};
    try {
      json = JSON.parse(bodyText);
    } catch {
      /* non-JSON body (e.g. an HTML error page) — keep the raw text below */
    }
    taskId = json?.data?.taskId ?? "";
    if (!taskId) {
      const reason = json.msg || bodyText.slice(0, 160) || "no taskId";
      return { error: `kie submit rejected (HTTP ${res.status}, code ${json.code ?? "?"}: ${reason})` };
    }
  } catch (e) {
    return { error: `kie submit error: ${(e as Error).message}` };
  }

  while (Date.now() + KIE_POLL_MS < deadline) {
    await sleep(KIE_POLL_MS);
    try {
      const res = await fetch(
        `${KIE_BASE}/record-info?taskId=${encodeURIComponent(taskId)}`,
        { headers: { Authorization: `Bearer ${key}` } },
      );
      const d = (await res.json()) as {
        data?: { successFlag?: number; errorMessage?: string; response?: { resultUrls?: string[] } };
      };
      const flag = d?.data?.successFlag;
      if (flag === 1) {
        const url = d?.data?.response?.resultUrls?.[0];
        return url ? { url } : { error: "kie returned no image url" };
      }
      // Carry kie's own reason (e.g. "Image fetch failed") so the operator sees
      // why it failed, instead of a blind generic "generation failed".
      if (flag === 2 || flag === 3) {
        return {
          error: d.data?.errorMessage
            ? `kie generation failed: ${d.data.errorMessage}`
            : "kie generation failed",
        };
      }
    } catch {
      // transient poll error — keep trying within the deadline
    }
  }
  return { error: "kie generation timed out" };
}

// Whole-call budget (submit + poll + one retry), kept under the 300s Vercel cap
// with margin for download/badge/upload afterwards. The clean & scene slides run
// concurrently, so the route's wall-clock is ≈ this, not twice it.
const KIE_TOTAL_BUDGET_MS = 230_000;
// A retry only helps if there's time for a fresh generation to plausibly finish.
const KIE_RETRY_MIN_REMAINING_MS = 70_000;

export async function generateImage(
  prompt: string,
  opts: KieImageOpts = {},
  /** Epoch-ms deadline shared with the caller's other attempts; defaults to now + 230s. */
  deadlineAt?: number,
): Promise<ImageGenResult> {
  const key = process.env.KIE_API_KEY;
  if (!key) return { error: "KIE_API_KEY not configured" };

  // kie.ai's gpt4o-image fails ~10–15% of generations transiently (per Valentin's
  // notes in drinkbring-product-catalog/scripts/image-generation/README.md). A
  // single retry on a "generation failed" / "no image url" / "timed out" turns
  // most of those into successes for ~$0.02 extra. The retry shares one deadline
  // with the first attempt so the total can never overrun the serverless cap.
  // Submit/network errors aren't retried — they're usually configuration.
  const deadline = deadlineAt ?? Date.now() + KIE_TOTAL_BUDGET_MS;
  const first = await kieAttempt(prompt, opts, key, deadline);
  if ("url" in first) return first;
  // Retry transient failures (kie's gpt4o-image flakes ~10–15%), but never a
  // fetch failure — the ref won't become reachable on a second try, so retrying
  // just burns credits. `startsWith` keeps matching now that the error may carry
  // kie's appended reason.
  const retryable =
    !/fetch/i.test(first.error) &&
    (first.error.startsWith("kie generation failed") ||
      first.error.startsWith("kie returned no image url") ||
      first.error.startsWith("kie generation timed out"));
  if (!retryable) return first;
  if (Date.now() > deadline - KIE_RETRY_MIN_REMAINING_MS) return first;
  const second = await kieAttempt(prompt, opts, key, deadline);
  if ("url" in second) return second;
  return { error: `${first.error} (retry: ${second.error})` };
}

/**
 * Render on kie.ai and store the result durably: the kie.ai counterpart of
 * generateBlogHeroImageWithRefs / generateImageFromRef. `transform` runs on the
 * downloaded bytes before upload (cover title + logo, social brand layer), same
 * fail-soft contract as the OpenAI generators.
 *
 * Bounded by generateImage's 230s budget, so it always returns inside the 300s
 * serverless cap (with room for the download/compose/upload).
 *
 * When kie can't fetch the reference photos and `textOnlyPrompt` is given, it
 * retries ONCE without references (like the OpenAI path does when references
 * fail to load), but only if the failure came back fast enough to leave time
 * for a full render. Without `textOnlyPrompt` (social posts: an image without
 * the real bottle is useless) the fetch error is returned as is.
 */
export async function generateImageViaKie(
  prompt: string,
  storageKey: string,
  refImageUrls: string[],
  opts: BlogImageOpts & { size?: string; textOnlyPrompt?: string } = {},
): Promise<ImageGenResult & { usedRefs?: boolean }> {
  const size = opts.size ?? "3:2";
  // ONE deadline for the whole call, text-only retry included.
  const deadline = Date.now() + KIE_TOTAL_BUDGET_MS;
  let usedRefs = refImageUrls.length > 0;
  let r = await generateImage(prompt, { size, refImageUrls }, deadline);
  if (
    "error" in r &&
    usedRefs &&
    opts.textOnlyPrompt &&
    /fetch/i.test(r.error) &&
    deadline - Date.now() > KIE_RETRY_MIN_REMAINING_MS
  ) {
    console.warn(`kie could not use the reference photos (${r.error}); retrying text-only`);
    usedRefs = false;
    r = await generateImage(opts.textOnlyPrompt, { size }, deadline);
  }
  if ("error" in r) return r;
  const url = await rehostImage(r.url, storageKey, { transform: opts.transform });
  return { url, usedRefs };
}

/* ---------------------------------------------------------------------------
   Async kie job (submit + separate poll).

   gpt4o-image can run several minutes when kie is loaded — longer than any
   serverless request may stay open. These two split the job so the CLIENT can
   poll across many short requests: `submitKieJob` fires the job and returns its
   id immediately; `pollKieJob` reports done / still-running / failed on demand.
--------------------------------------------------------------------------- */

/** Submit a kie.ai image job; returns its taskId without waiting for the render. */
export async function submitKieJob(
  prompt: string,
  opts: KieImageOpts = {},
): Promise<{ taskId: string } | { error: string }> {
  const key = process.env.KIE_API_KEY;
  if (!key) return { error: "KIE_API_KEY not configured" };
  const payload: Record<string, unknown> = { size: opts.size ?? "3:2", nVariants: 1, prompt };
  const files = kieFiles(opts);
  if (files.length) payload.filesUrl = files;
  try {
    const res = await fetch(`${KIE_BASE}/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const bodyText = await res.text();
    let json: { code?: number; msg?: string; data?: { taskId?: string } } = {};
    try {
      json = JSON.parse(bodyText);
    } catch {
      /* non-JSON error page — fall through to the reason below */
    }
    const taskId = json?.data?.taskId ?? "";
    if (!taskId) {
      const reason = json.msg || bodyText.slice(0, 160) || "no taskId";
      return { error: `kie submit rejected (HTTP ${res.status}, code ${json.code ?? "?"}: ${reason})` };
    }
    return { taskId };
  } catch (e) {
    return { error: `kie submit error: ${(e as Error).message}` };
  }
}

/** Poll a kie.ai job once: the result url when done, `pending` while it runs,
 *  or kie's real reason on failure. Network blips report `pending` so the client
 *  keeps trying rather than giving up. */
export async function pollKieJob(
  taskId: string,
): Promise<{ url: string } | { pending: true } | { error: string }> {
  const key = process.env.KIE_API_KEY;
  if (!key) return { error: "KIE_API_KEY not configured" };
  try {
    const res = await fetch(`${KIE_BASE}/record-info?taskId=${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const d = (await res.json()) as {
      data?: { successFlag?: number; errorMessage?: string; response?: { resultUrls?: string[] } };
    };
    const flag = d?.data?.successFlag;
    if (flag === 1) {
      const url = d?.data?.response?.resultUrls?.[0];
      return url ? { url } : { error: "kie returned no image url" };
    }
    if (flag === 2 || flag === 3) {
      return { error: d.data?.errorMessage ? `kie generation failed: ${d.data.errorMessage}` : "kie generation failed" };
    }
    return { pending: true };
  } catch {
    return { pending: true };
  }
}

function extFor(contentType: string): string {
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  return "png";
}

/**
 * Upload a locally-produced image buffer to the public `media` bucket and return
 * a durable, cache-busted public URL. Unlike rehostImage there's no remote source
 * to fetch — used by code-composited slides (e.g. the white-key clean studio).
 * Returns null on failure so the caller can fall back to another method.
 */
export async function uploadImageBuffer(
  buf: Buffer,
  keyBase: string,
  contentType = "image/png",
): Promise<string | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;
  try {
    const key = `${keyBase}.${extFor(contentType)}`;
    const { error } = await sb.storage
      .from(MEDIA_BUCKET)
      .upload(key, buf, { contentType, upsert: true });
    if (error) {
      console.error(`uploadImageBuffer failed (${key}): ${error.message}`);
      return null;
    }
    const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
    return `${publicUrl}?v=${Date.now()}`;
  } catch (e) {
    console.error(`uploadImageBuffer error (${keyBase}): ${(e as Error).message}`);
    return null;
  }
}

/**
 * Download a (temporary) remote image and re-upload it to the public `media`
 * Supabase Storage bucket, returning a DURABLE public URL that survives kie.ai's
 * expiry. `keyBase` is the object path without extension (e.g. "blog/42/hero");
 * the real extension is derived from the source content-type.
 *
 * Fail-soft by design: any problem (no service key, fetch error, upload error)
 * returns the original `sourceUrl` rather than throwing — a storage hiccup must
 * never lose a freshly-generated (and already-paid-for) image. The returned URL
 * carries a `?v=` cache-buster so re-generations show immediately despite the
 * stable storage key.
 */
export async function rehostImage(
  sourceUrl: string,
  keyBase: string,
  opts: { transform?: (buf: Buffer) => Promise<Buffer> } = {},
): Promise<string> {
  const sb = getSupabaseAdminClient();
  if (!sb) return sourceUrl;
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) {
      console.error(`rehostImage: source fetch ${res.status} for ${sourceUrl}`);
      return sourceUrl;
    }
    let contentType = res.headers.get("content-type") ?? "image/png";
    let body = Buffer.from(await res.arrayBuffer());
    // Optional in-flight transform (e.g. composite a logo badge before upload).
    // Fail-soft: if the transform throws, ship the untouched image rather than
    // losing the (already paid for) generation.
    if (opts.transform) {
      try {
        body = Buffer.from(await opts.transform(body));
        // A transform always emits PNG bytes via canvas.toBuffer("image/png"),
        // so override the source MIME so the upload + ext match the new bytes.
        contentType = "image/png";
      } catch (e) {
        console.error(`rehostImage transform failed (${keyBase}): ${(e as Error).message}`);
      }
    }
    const key = `${keyBase}.${extFor(contentType)}`;
    const { error } = await sb.storage
      .from(MEDIA_BUCKET)
      .upload(key, body, { contentType, upsert: true });
    if (error) {
      console.error(`rehostImage: upload failed (${key}): ${error.message}`);
      return sourceUrl;
    }
    const publicUrl = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
    // Stable key + upsert means the URL is reused on re-generate; bust the CDN
    // cache so the operator sees the new image, not the overwritten old one.
    return `${publicUrl}?v=${Date.now()}`;
  } catch (e) {
    console.error(`rehostImage error (${keyBase}): ${(e as Error).message}`);
    return sourceUrl;
  }
}
