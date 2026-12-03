/**
 * POST /api/catalog/upload-sheet
 *
 * Parse only. Takes a "file" field (.xls/.xlsx), returns JSON { rows, mapping }.
 * Writes nothing to the shop and calls no Claude (a stock list is also kept for
 * „За редакция“). The upload card stashes
 * the result in the browser and sends the user to /catalog/review, where each
 * product is edited and approved one-by-one (that path calls
 * /api/catalog/approve-product to enrich + create).
 */
import { parseSheetBuffer } from "@/lib/sheet-parser";
import { findCatalogDuplicates } from "@/lib/catalog-dedup";
import { getNextFreeSku, getVariantIndexBySku } from "@/lib/cloudcart";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { goodsStateFromUpload } from "@/lib/za-redakcia";
import { keepUploadedGoodsSheet } from "@/lib/review-batches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Bumped from 45s: we now also read the live variant index (~31 pages) to flag
// price/stock drift per row. Best-effort, so a timeout just drops that signal.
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

    // Read the live variant index FIRST so duplicate detection can match on the
    // exact Код (authoritative) before falling back to fuzzy names. Also drives
    // the price/stock-drift signal below. Read-only; best-effort — on any failure
    // `index` is null and everything degrades to the old name-only behaviour.
    let index: Awaited<ReturnType<typeof getVariantIndexBySku>> | null = null;
    try {
      index = await getVariantIndexBySku();
    } catch {
      index = null;
    }

    // Flag rows that look like products we already carry, so the reviewer can
    // skip re-creating duplicates. Код-exact match first (language-proof), then
    // fuzzy name. Best-effort: on any failure each row simply carries no match.
    const dups = await findCatalogDuplicates(
      parsed.rows.map((r) => ({ name: r.name, volume: r.volume, price: r.price, sku: r.sku })),
      index,
    );

    const rows = parsed.rows.map((r, i) => {
      const code = r.sku?.trim();
      const v = code && index ? index.bySku.get(code) : undefined;
      return {
        ...r,
        duplicate: dups[i]?.duplicate ?? null,
        alternatives: dups[i]?.alternatives ?? [],
        // Only meaningful when the check actually ran. Found → the shop's
        // numbers; matched nothing → null (a new product); no check → absent.
        live: index
          ? v
            ? {
                price: v.priceCents != null ? v.priceCents / 100 : null,
                qty: v.quantity,
                productId: v.productId,
              }
            : null
          : undefined,
      };
    });
    const duplicateCount = rows.filter((r) => r.duplicate).length;
    const inShopCount = rows.filter((r) => r.live != null).length;

    // Offer sheets carry no КОД column — prefill by continuing the store's own
    // Microinvest code sequence (max live code + 1), reusing the index we just
    // pulled; fall back to the light getNextFreeSku only if it didn't load. So
    // the review's КОД column is never empty. Editable in the UI; best-effort.
    if (rows.some((r) => !r.sku)) {
      let nextSku: number | null = null;
      if (index && index.bySku.size > 0) {
        let max = 0;
        for (const sku of index.bySku.keys()) {
          if (/^\d+$/.test(sku)) max = Math.max(max, Number(sku));
        }
        nextSku = max > 0 ? max + 1 : null;
      }
      if (nextSku == null) nextSku = await getNextFreeSku();
      if (nextSku != null) {
        for (const r of rows) {
          if (!r.sku) r.sku = String(nextSku++);
        }
      }
    }

    await logActivity({
      action: "catalog.upload",
      entityType: "catalog",
      entityLabel: file.name || "Файл с продукти",
      status: "uploaded",
      metadata: { rows: rows.length, possibleDuplicates: duplicateCount, alreadyInShop: inShopCount },
    });
    // A stock list also feeds „За одобрение → За редакция“. Best effort.
    const goods = goodsStateFromUpload(rows, parsed.mapping, file.name || "Файл с продукти");
    if (goods) {
      await keepUploadedGoodsSheet(goods).catch((e) =>
        console.error("keepUploadedGoodsSheet failed:", (e as Error).message),
      );
    }
    return json({ rows, mapping: parsed.mapping });
  } catch (e) {
    return json({ error: (e as Error).message }, 422);
  }
}
