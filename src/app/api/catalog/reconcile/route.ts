/**
 * /api/catalog/reconcile — the „За редакция“ report (sheet ↔ live shop).
 *
 * POST: takes a "file" field (Microinvest .xls/.xlsx export), parses it, pulls
 *       every live CloudCart variant (GET only), and returns the stock and price
 *       differences. The result is remembered (app_settings, see
 *       src/lib/stock-diff-store.ts) so the screen still shows it after reload.
 * GET:  the last remembered result, or { last: null }.
 *
 * Read-only towards the shop: no CloudCart mutations, no Claude, no credits.
 * See src/lib/reconcile.ts.
 */
import { parseSheetBuffer } from "@/lib/sheet-parser";
import { getVariantIndexBySku } from "@/lib/cloudcart";
import { reconcile, type ReconcileInput } from "@/lib/reconcile";
import { getProductNamesByCloudcartIds } from "@/lib/products";
import { getLastStockDiff, saveLastStockDiff, type StoredStockDiff } from "@/lib/stock-diff-store";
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

/** https://drinkbring.com from CLOUDCART_API_BASE (https://drinkbring.com/api/v2). */
function shopOrigin(): string | null {
  try {
    const base = process.env.CLOUDCART_API_BASE;
    return base ? new URL(base).origin : null;
  } catch {
    return null;
  }
}

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  const last = await getLastStockDiff();
  return json({ last });
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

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

    // Site-only rows come from a live variant, which carries no name: fill it
    // from the product mirror (falls back to the CloudCart id).
    const nameless = report.rows.filter((r) => !r.name && r.productId != null);
    if (nameless.length > 0) {
      const names = await getProductNamesByCloudcartIds(nameless.map((r) => r.productId as number));
      for (const r of nameless) {
        const hit = names.get(r.productId as number);
        r.name = hit?.name ?? `Продукт #${r.productId}`;
        r.category = hit?.category ?? null;
      }
    }

    const result: StoredStockDiff = {
      report,
      fileName: file.name || "Файл с продукти",
      // When false the UI says so, because the stock check has nothing to compare against.
      hasQuantity: input.some((r) => r.quantity != null),
      liveVariants: bySku.size,
      shopOrigin: shopOrigin(),
      checkedAt: new Date().toISOString(),
      checkedBy: user.email ?? null,
    };

    const saved = await saveLastStockDiff(result, user.id);

    await logActivity({
      action: "catalog.reconcile",
      entityType: "catalog",
      entityLabel: result.fileName,
      status: "checked",
      metadata: {
        total: report.summary.total,
        stockDiff: report.summary.stockDiff,
        priceDrift: report.summary.priceDrift,
        outOfStock: report.summary.outOfStock,
        missing: report.summary.missing,
      },
    });

    return json({ ...result, saved: saved.ok });
  } catch (e) {
    return json({ error: (e as Error).message }, 422);
  }
}
