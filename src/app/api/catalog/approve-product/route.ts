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
 *     → Create the product in CloudCart as a draft (category relationship), then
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
} from "@/lib/cloudcart";
import { getBrandSiblings } from "@/lib/products";
import { resolveCategoryId } from "@/lib/category-map";
import { getAuthUser, unauthorized } from "@/lib/auth";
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

/** Pull a human-readable message out of a CloudCart JSON:API error body. */
function ccErrorMessage(body: unknown, status: number): string {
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
  description?: string | null;
  /** Storefront subheading (CloudCart short_description) — plain text, shop
   *  convention „Уиски Аберлор 10 г. 700 мл 40%“. Generated with the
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
};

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
          // Always available: no stock tracking, so the product is buyable
          // immediately and never shows out-of-stock (fulfilled manually).
          tracking: "no",
        },
        Date.now(),
      );

      if (!(result.status >= 200 && result.status < 300 && result.productId != null)) {
        return json({ error: ccErrorMessage(result.body, result.status) }, 502);
      }

      const warns: string[] = [];
      if (p.price != null || p.sku) {
        const variant = await createVariant({
          productId: result.productId,
          price: p.price != null ? Math.round(Number(p.price) * 100) : undefined,
          sku: p.sku ?? null,
          quantity: 0,
        });
        if (!(variant.status >= 200 && variant.status < 300 && variant.variantId != null)) {
          warns.push(`без цена (${ccErrorMessage(variant.body, variant.status)})`);
        }
      }

      // Attach the generated slides as product photos — clean studio shot first
      // so it becomes the main image, then scene, then brand. Fail-soft: partial
      // image trouble is surfaced as a warn, never a failed create.
      const images = Array.isArray(p.images)
        ? p.images.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      if (images.length > 0) {
        const att = await attachProductImages(result.productId, images);
        if (att.attached < att.total) {
          warns.push(
            `снимки ${att.attached}/${att.total}${att.errors[0] ? ` (${att.errors[0]})` : ""}`,
          );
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
      }

      const warn = warns.length ? warns.join(" · ") : undefined;

      await logActivity({
        action: "catalog.create",
        entityType: "product",
        entityId: result.productId,
        entityLabel: p.name,
        status: "created",
        metadata: { warn: warn ?? null, images: images.length, linked, vendorSet },
      });
      return json({ productId: result.productId, warn, linked });
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
  }

  return json({ error: "Непознато действие." }, 400);
}
