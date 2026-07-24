/**
 * POST /api/catalog/reconcile
 *
 * Read-only drift report. Takes a "file" field (Microinvest .xls/.xlsx export),
 * parses it, pulls every live CloudCart variant, and returns the price/stock
 * differences between the sheet and the storefront. Writes NOTHING back — no
 * Claude, no CloudCart mutations, no credits. See src/lib/reconcile.ts.
 */
import { parseSheetBuffer } from "@/lib/sheet-parser";
import { getVariantIndexBySku } from "@/lib/cloudcart";
import { reconcile, type ReconcileInput } from "@/lib/reconcile";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The variant pull is ~31 sequential rate-limited pages; give it headroom.
export const maxDuration = 60;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return json({ error: "Invalid multipart form data." }, 400);
  }

  const file = formData.get("file") as File | null;
  if (!file) return json({ error: "Липсва файл (поле 'file')." }, 400);

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = parseSheetBuffer(buf);

    if (!parsed.mapping.sku) {
      return json(
        {
          error:
            "Файлът няма колона с код (Код). Сверката свързва продуктите по код, затова е задължителна.",
        },
        422,
      );
    }

    const input: ReconcileInput[] = parsed.rows.map((r) => ({
      kod: r.sku,
      name: r.name,
      category: r.category,
      price: r.price,
      quantity: r.quantity,
    }));

    const { bySku, dupeSkus } = await getVariantIndexBySku();
    const report = reconcile(input, bySku, dupeSkus);

    await logActivity({
      action: "catalog.reconcile",
      entityType: "catalog",
      entityLabel: file.name || "Файл с продукти",
      status: "checked",
      metadata: {
        total: report.summary.total,
        priceDrift: report.summary.priceDrift,
        outOfStock: report.summary.outOfStock,
        missing: report.summary.missing,
      },
    });

    return json({
      report,
      fileName: file.name,
      // Whether the sheet carried a stock column at all — when false the UI says
      // so, because the out-of-stock check has nothing to compare against.
      hasQuantity: input.some((r) => r.quantity != null),
      liveVariants: bySku.size,
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 422);
  }
}
