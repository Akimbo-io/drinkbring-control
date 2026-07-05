/**
 * POST /api/catalog/upload-sheet
 *
 * Parse only. Takes a "file" field (.xls/.xlsx), returns JSON { rows, mapping }.
 * Touches NOTHING external — no Claude, no CloudCart. The upload card stashes
 * the result in the browser and sends the user to /catalog/review, where each
 * product is edited and approved one-by-one (that path calls
 * /api/catalog/approve-product to enrich + create).
 */
import { parseSheetBuffer } from "@/lib/sheet-parser";
import { findCatalogDuplicates } from "@/lib/catalog-dedup";
import { getNextFreeSku } from "@/lib/cloudcart";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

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

    // Flag rows that look like products we already carry, so the reviewer can
    // skip re-creating duplicates. Best-effort: on any failure each row simply
    // carries no match and the upload proceeds unchanged.
    const dups = await findCatalogDuplicates(
      parsed.rows.map((r) => ({ name: r.name, volume: r.volume, price: r.price })),
    );
    const rows = parsed.rows.map((r, i) => ({
      ...r,
      duplicate: dups[i]?.duplicate ?? null,
      alternatives: dups[i]?.alternatives ?? [],
    }));
    const duplicateCount = rows.filter((r) => r.duplicate).length;

    // Offer sheets carry no КОД column — prefill by continuing the store's own
    // Microinvest code sequence (next free number from the live variants), so
    // the review's КОД column is never empty. Editable in the UI; best-effort
    // (a CloudCart hiccup just leaves the codes blank, never blocks the upload).
    if (rows.some((r) => !r.sku)) {
      let nextSku = await getNextFreeSku();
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
      metadata: { rows: rows.length, possibleDuplicates: duplicateCount },
    });
    return json({ rows, mapping: parsed.mapping });
  } catch (e) {
    return json({ error: (e as Error).message }, 422);
  }
}
