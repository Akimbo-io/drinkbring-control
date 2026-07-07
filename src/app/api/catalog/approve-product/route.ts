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
import { generateAiDescription, mineProductKeywords } from "@/lib/ai-enrichment";
import { createProduct, createVariant } from "@/lib/cloudcart";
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
  /** Sheet attributes (region, grape, vintage, volume, ABV) as a fact line —
   *  fed to the AI as its fact source so wine copy stays accurate. */
  specs?: string | null;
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
      const description = await generateAiDescription({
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
      return json({ description });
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
          categoryId,
          active: "yes",
          draft: "yes",
        },
        Date.now(),
      );

      if (!(result.status >= 200 && result.status < 300 && result.productId != null)) {
        return json({ error: ccErrorMessage(result.body, result.status) }, 502);
      }

      let warn: string | undefined;
      if (p.price != null || p.sku) {
        const variant = await createVariant({
          productId: result.productId,
          price: p.price != null ? Math.round(Number(p.price) * 100) : undefined,
          sku: p.sku ?? null,
          quantity: 0,
        });
        if (!(variant.status >= 200 && variant.status < 300 && variant.variantId != null)) {
          warn = `без цена (${ccErrorMessage(variant.body, variant.status)})`;
        }
      }

      await logActivity({
        action: "catalog.create",
        entityType: "product",
        entityId: result.productId,
        entityLabel: p.name,
        status: "created",
        metadata: { warn: warn ?? null },
      });
      return json({ productId: result.productId, warn });
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
  }

  return json({ error: "Непознато действие." }, 400);
}
