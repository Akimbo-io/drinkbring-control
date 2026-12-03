/**
 * POST /api/catalog/approve-product
 *
 * Per-row engine behind the sheet-review page. Two actions on one product:
 *
 *   action = "describe"
 *     → Mine keywords + generate the Bulgarian AI description. Touches NO store.
 *       Returns { description }. The reviewer edits it before confirming.
 *
 *   action = "create"
 *     → Create the product in CloudCart, on sale at once (category relationship), then
 *       attach a variant carrying price + SKU. Returns { productId, warn? }.
 *       A variant failure is surfaced as a non-fatal `warn` (the product is kept).
 *
 * Body: { action, product: { name, sku?, category?, categoryId?, price?, description? } }
 */
import {
  generateAiDescription,
  mineProductKeywords,
  normalizeSubheading,
} from "@/lib/ai-enrichment";
import {
  createProduct,
  createVariant,
  attachProductImages,
  linkRelatedProducts,
  setProductVendor,
  findVariantsBySku,
  patchVariantPrice,
  patchVariantQuantity,
  patchProductDescription,
  patchProductTags,
  getExistingProductTags,
} from "@/lib/cloudcart";
import { generateProductTags, mergeTags, dedupeTags } from "@/lib/product-tags";
import { toMetaDescription } from "@/lib/seo-text";
import { createQuantityFor, stockTrackingFor, updateQuantityFor } from "@/lib/catalog-stock";
import { getBrandSiblings } from "@/lib/products";
import { resolveCategoryId } from "@/lib/category-map";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { isLiveMode } from "@/lib/app-settings";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Litres/millilitres out of a product name or its spec line, in ml. */
function parseVolumeMl(text: string): number | null {
  // First plausible volume token: "750ml", "0,75 л", "1.5 l", "50 cl", "700мл".
  // NB: a trailing `\b` is useless here — JS `\b` treats Cyrillic as non-word, so
  // it never fires after "л"/"мл". Use a not-a-letter lookahead instead, which
  // also stops a bare "l" from matching inside a word like "Solera".
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(ml|мл|cl|сл|l|л)(?![a-zа-я])/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2].toLowerCase();
  const ml = unit === "l" || unit === "л" ? n * 1000 : unit === "cl" || unit === "сл" ? n * 10 : n;
  return ml > 0 && ml <= 20000 ? Math.round(ml) : null; // sanity bound
}

/** Shipping weight in grams, estimated from bottle volume. The shop lists ~1000g
 *  for a 700ml bottle, i.e. roughly liquid + ~300g of glass/closure, so we use
 *  volume_ml + 300 and fall back to 1200g (a standard 750ml wine) when the volume
 *  can't be read — shipping cost is weight-tiered, so an estimate beats null. */
function estimateWeightGrams(...sources: Array<string | null | undefined>): number {
  for (const s of sources) {
    const ml = s ? parseVolumeMl(s) : null;
    if (ml) return ml + 300;
  }
  return 1200;
}

/** Pull a human-readable message out of a CloudCart JSON:API error body. */
function ccErrorMessage(body: unknown, status: number): string {
  if (typeof body === "string" && body) return body; // an error thrown before the shop answered
  const b = body as { errors?: Array<{ detail?: string; title?: string }> } | null;
  const first = b?.errors?.[0];
  const msg = first?.detail || first?.title;
  return msg ? `CloudCart ${status}: ${msg}` : `CloudCart ${status}`;
}

type ProductPayload = {
  name?: string;
  sku?: string | null;
  category?: string | null;
  categoryId?: number;
  price?: number | null;
  /** Showroom stock for the created variant. Comes from the sheet's „Количество"
   *  column and is editable in the review drawer. Was previously hardcoded to 0
   *  on create, which is why new products landed in the shop showing no stock. */
  quantity?: number | null;
  /** Explicit opt-out of stock tracking: true = the product stays buyable at any
   *  quantity. Absent / false = tracking ON, out of stock at 0 (client decision
   *  28 Oct 2026). The old `trackStock` field is deliberately ignored: older
   *  clients sent `trackStock: false` by default, which must not switch
   *  tracking off any more. */
  sellWithoutStock?: boolean;
  description?: string | null;
  /** Storefront subheading (CloudCart short_description) — plain text, shop
   *  convention „Уиски Аберлор 10 г. 700 мл 40%". Generated with the
   *  description; editable in the review sheet before create. */
  subheading?: string | null;
  /** SEO meta description (≤160). Omit to let createProduct derive one from the
   *  body copy — only sent when the operator wrote their own in the panel. */
  seoDescription?: string | null;
  /** Sheet attributes (region, grape, vintage, volume, ABV) as a fact line —
   *  fed to the AI as its fact source so wine copy stays accurate. */
  specs?: string | null;
  /** Generated slide URLs to attach as product photos, in display order
   *  ([clean, brand, scene]). The first becomes the product's main image. */
  images?: string[] | null;
  /** CloudCart product ids to attach as "linked products" (the storefront
   *  „може да ви хареса" block). These are the ones the operator ticked in the
   *  panel, so they're used verbatim — re-deriving them here could link a
   *  different set than the one she just approved. */
  linkedIds?: number[] | null;
  /** Brand from the sheet, when the sheet had a brand column. Only used to seed
   *  the sibling lookup on the legacy path below. */
  brand?: string | null;
  /** Resolved CloudCart category NAME — same-category siblings rank first. */
  categoryName?: string | null;
  /** CloudCart vendor (= brand) the panel resolved alongside the picks, so the
   *  create path doesn't repeat the lookup just to assign it. */
  vendorId?: string | null;
  /** Search tags edited by the operator. Absent → generated from name, brand,
   *  category and specs (src/lib/product-tags.ts). */
  tags?: string[] | null;
};

/** The tags this product should get: the operator's list when sent, else the
 *  deterministic generator. Never throws. */
function tagsFor(p: ProductPayload): string[] {
  if (Array.isArray(p.tags) && p.tags.length > 0) {
    return dedupeTags(p.tags.filter((t): t is string => typeof t === "string"));
  }
  return generateProductTags({
    name: p.name ?? "",
    category: p.categoryName ?? p.category ?? null,
    brand: p.brand ?? null,
    specs: p.specs ?? null,
  });
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: { action?: string; product?: ProductPayload };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }

  const action = body.action;
  const p = body.product ?? {};
  if (!p.name?.trim()) return json({ error: "Липсва име на продукт." }, 400);

  if (action === "describe") {
    // Paid Anthropic call — gate on balance and meter it, like the sibling
    // catalog/enrich and catalog/refine routes (this one used to escape both).
    const charge = costOf("product.description");
    const gate = await canAfford(charge.credits);
    if (!gate.ok) return insufficientCredits(gate);
    try {
      const keywords = await mineProductKeywords(p.name, null, p.category ?? null);
      const { description, subheading, seoDescription } = await generateAiDescription({
        name: p.name,
        category: p.category ?? null,
        brand_name: null,
        // The sheet's spec line (region, grape, vintage, ABV…) is the fact source
        // the AI is told to preserve; fall back to any scraped description.
        original_description: p.specs ?? p.description ?? null,
        keywords,
        sku: p.sku ?? null,
      });
      await logActivity({
        action: "catalog.describe",
        entityType: "product",
        entityLabel: p.name,
        status: "generated",
      });
      await recordUsage({
        action: "product.description",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "product",
        entityLabel: p.name,
      });
      return json({ description, subheading, seoDescription });
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
  }

  // Master safety switch (app_settings.live_mode): "update" patches price and
  // stock on a live product and "create" adds a product to the shop, so both
  // wait while the dashboard is in test mode. "describe" above touches no store.
  if ((action === "update" || action === "create") && !(await isLiveMode())) {
    return json(
      {
        error:
          "Таблото е в режим „Проба“, затова магазинът не е променен. Собственикът може да го превключи на „На живо“ в Настройки.",
      },
      409,
    );
  }

  if (action === "update") {
    // Update an EXISTING product in place, matched by its Код (SKU), instead of
    // creating a duplicate. Scope: price + stock + reviewed text (description /
    // subheading / SEO). Photos and related-product links are left as they are —
    // the product already has them, and re-pushing would stack or clobber. No
    // credit charge: these are plain CloudCart PATCHes (any AI spend already
    // happened at "describe" time).
    const code = p.sku?.trim();
    if (!code) return json({ error: "Липсва код за обновяване." }, 400);

    let matches;
    try {
      matches = await findVariantsBySku(code);
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
    if (matches.length === 0) {
      // The code isn't in the shop after all — tell the client to create instead.
      return json({ error: "not-in-shop", code: "NOT_IN_SHOP" }, 409);
    }
    if (matches.length > 1) {
      // Reused code across products — refuse to guess which one she meant.
      return json(
        { error: `Кодът ${code} се използва от ${matches.length} продукта — обнови ръчно в CloudCart.` },
        409,
      );
    }
    const { variantId, productId } = matches[0];

    const warns: string[] = [];

    // Price — only when it actually differs from the live variant.
    if (p.price != null && productId != null) {
      const cents = Math.round(Number(p.price) * 100);
      if (cents > 0 && cents !== matches[0].priceCents) {
        const res = await patchVariantPrice(variantId, cents).catch((e: Error) => ({
          status: 0,
          body: e.message,
        }));
        if (!(res.status >= 200 && res.status < 300)) {
          warns.push(`цената не се обнови (${ccErrorMessage(res.body, res.status)})`);
        }
      }
    }

    // Stock — the sheet's „Количество", only when it is a real number that
    // differs from the live variant. A blank cell writes nothing, so it can
    // never zero out a product. Until this was added the update path skipped
    // stock entirely: a row whose only change was the count came back „обновен"
    // while the shop kept the old number.
    let stockUpdated = false;
    const newQuantity = updateQuantityFor(p.quantity, matches[0].quantity);
    if (newQuantity != null) {
      const res = await patchVariantQuantity(variantId, newQuantity).catch((e: Error) => ({
        status: 0,
        body: e.message,
      }));
      if (res.status >= 200 && res.status < 300) stockUpdated = true;
      else warns.push(`наличността не се обнови (${ccErrorMessage(res.body, res.status)})`);
    }

    // Text — only when the reviewer actually has a description to write (a row
    // she only fixed the price on carries none, and we must not blank the shop's
    // existing copy). Subheading + SEO ride along, same as the copy-commit path.
    let textUpdated = false;
    if (productId != null && p.description?.trim()) {
      const res = await patchProductDescription(productId, p.description.trim(), {
        shortDescription: normalizeSubheading(p.subheading) ?? undefined,
        seoDescription:
          p.seoDescription?.trim() || toMetaDescription(p.description) || undefined,
      }).catch((e: Error) => ({ status: 0, body: e.message }));
      if (res.status >= 200 && res.status < 300) textUpdated = true;
      else warns.push(`текстът не се обнови (${ccErrorMessage(res.body, res.status)})`);
    }

    // Search tags, MERGED into whatever the product already has (manual tags
    // are never dropped). If the current tags can't be read we skip rather than
    // risk overwriting ones we couldn't see.
    let tagsAdded: string[] = [];
    if (productId != null) {
      const existing = await getExistingProductTags(productId).catch(() => null);
      if (!existing) {
        warns.push("таговете не се обновиха (не можах да прочета текущите)");
      } else {
        const { tags, added } = mergeTags(existing.tags, tagsFor(p));
        if (added.length > 0) {
          const res = await patchProductTags(productId, tags).catch((e: Error) => ({
            status: 0,
            body: e.message,
          }));
          if (res.status >= 200 && res.status < 300) tagsAdded = added;
          else warns.push(`без тагове (${ccErrorMessage(res.body, res.status)})`);
        }
      }
    }

    const warn = warns.length ? warns.join(" · ") : undefined;
    await logActivity({
      action: "catalog.update",
      entityType: "product",
      entityId: productId ?? undefined,
      entityLabel: p.name,
      status: "updated",
      metadata: { warn: warn ?? null, code, textUpdated, stockUpdated, tagsAdded },
    });
    return json({ productId, updated: true, warn, tagsAdded, stockUpdated });
  }

  if (action === "create") {
    const categoryId =
      Number(p.categoryId) || resolveCategoryId(p.category ?? null, null, p.name);
    try {
      const result = await createProduct(
        {
          name: p.name,
          description: p.description || undefined,
          // Normalized here too — the operator can hand-edit the field, and
          // short_description must stay a single plain-text line.
          shortDescription: normalizeSubheading(p.subheading) ?? undefined,
          // Absent → createProduct derives the ≤160 meta from the body copy.
          seoDescription: p.seoDescription?.trim() || undefined,
          categoryId,
          active: "yes",
          // Publish straight to the storefront (not a hidden draft) — reviewed
          // rows are ready to sell once created.
          draft: "no",
          // Stock tracking ON by default („Проследяване на количеството"): the
          // shop sells only what is in stock and blocks the sale at 0. The
          // reviewer can opt a single product out (sell without stock).
          tracking: stockTrackingFor(p),
          // Every product in the shop is shippable; without this CloudCart
          // defaults a new product to shipping:"no" (not-shippable bottle).
          shipping: "yes",
        },
        Date.now(),
      );

      if (!(result.status >= 200 && result.status < 300 && result.productId != null)) {
        return json({ error: ccErrorMessage(result.body, result.status) }, 502);
      }

      const warns: string[] = [];
      // Attach the generated slides as product photos BEFORE the price record:
      // the shop locks in a product's main photo when its first variant is
      // created (or when a draft is published). Measured 2026-09-22 with three
      // throwaway products: photo→variant renders the photo, variant→photo
      // renders the shop logo until someone saves the product in admin. Clean
      // studio shot first, then scene, then brand. Fail-soft: partial image
      // trouble is surfaced as a warn, never a failed create.
      const images = Array.isArray(p.images)
        ? p.images.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      if (images.length > 0) {
        // The product exists by now: an error here must be a warn, or a second try makes a duplicate.
        const att = await attachProductImages(result.productId, images).catch((e: Error) => ({
          attached: 0,
          total: images.length,
          errors: [e.message],
        }));
        if (att.attached < att.total) {
          warns.push(
            `снимки ${att.attached}/${att.total}${att.errors[0] ? ` (${att.errors[0]})` : ""}`,
          );
        }
      }

      if (p.price != null || p.sku || p.quantity != null) {
        const variant = await createVariant({
          productId: result.productId,
          price: p.price != null ? Math.round(Number(p.price) * 100) : undefined,
          sku: p.sku ?? null,
          // Real showroom stock from the sheet / review drawer, clamped to a
          // non-negative integer. Unknown = 0, i.e. out of stock while tracking
          // is on (the review drawer warns about this before create).
          quantity: createQuantityFor(p),
          // Weight-tiered shipping needs a per-variant weight; estimate from the
          // bottle volume in the name/spec line (the shop sets one on every
          // variant, so a null here would leave the courier price uncomputable).
          weight: estimateWeightGrams(p.name, p.specs),
        }).catch((e: Error) => ({ status: 0, body: e.message as unknown, variantId: null }));
        if (!(variant.status >= 200 && variant.status < 300 && variant.variantId != null)) {
          warns.push(`без цена (${ccErrorMessage(variant.body, variant.status)})`);
        }
      }


      // Same-brand cross-links (the storefront „може да ви хареса" block) plus
      // the vendor the group belongs to. Both are FAIL-SOFT: the product already
      // exists at this point, so a link hiccup is a warn, never a failed create.
      //
      // `linkedIds` is what the operator ticked in the panel and is used as-is.
      // Only a client that didn't send the field falls back to deriving the set
      // here, so what she saw is always what the shop gets.
      const picked = Array.isArray(p.linkedIds)
        ? p.linkedIds.filter((n): n is number => Number.isFinite(n))
        : null;
      // The panel sends both the picks and the vendor it resolved, so the normal
      // path costs no extra lookup here. Only a client that sent neither falls
      // back to deriving them.
      const auto =
        picked === null || p.vendorId == null
          ? await getBrandSiblings(p.brand ?? null, {
              name: p.name,
              categoryHint: p.categoryName ?? null,
              limit: 6,
            }).catch(() => null)
          : null;
      const linkIds = picked ?? auto?.siblings.map((s) => s.cloudcartId) ?? [];

      let linked = 0;
      if (linkIds.length > 0) {
        const res = await linkRelatedProducts(result.productId, linkIds, {
          twoWay: true,
        }).catch((e: Error) => ({ status: 0, body: e.message }));
        if (res.status >= 200 && res.status < 300) linked = linkIds.length;
        else warns.push(`без свързани продукти (${ccErrorMessage(res.body, res.status)})`);
      }

      let vendorSet = false;
      const vendorId = p.vendorId ?? auto?.vendorId ?? null;
      if (vendorId) {
        const res = await setProductVendor(result.productId, vendorId).catch((e: Error) => ({
          status: 0,
          body: e.message,
        }));
        if (res.status >= 200 && res.status < 300) vendorSet = true;
        else warns.push(`без марка (${ccErrorMessage(res.body, res.status)})`);
      } else {
        // No vendor could be resolved — a brand-new brand with nothing else in the
        // shop. We deliberately do NOT auto-create a vendor; surface it so the
        // operator assigns/creates the brand by hand in CloudCart.
        warns.push("марката няма доставчик в магазина — задай я ръчно");
      }

      // Search tags for the site search (Frina, 11 Sep). A brand-new product has
      // no manual tags yet, so the generated list is the whole list. Fail-soft
      // like the rest: a tag hiccup is a warn, never a failed create.
      const tags = tagsFor(p);
      let tagsSet = false;
      if (tags.length > 0) {
        const res = await patchProductTags(result.productId, tags).catch((e: Error) => ({
          status: 0,
          body: e.message,
        }));
        if (res.status >= 200 && res.status < 300) tagsSet = true;
        else warns.push(`без тагове (${ccErrorMessage(res.body, res.status)})`);
      }

      const warn = warns.length ? warns.join(" · ") : undefined;

      await logActivity({
        action: "catalog.create",
        entityType: "product",
        entityId: result.productId,
        entityLabel: p.name,
        status: "created",
        metadata: { warn: warn ?? null, images: images.length, linked, vendorSet, tags, tagsSet },
      });
      return json({ productId: result.productId, warn, linked, tags: tagsSet ? tags : [] });
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
  }

  return json({ error: "Непознато действие." }, 400);
}