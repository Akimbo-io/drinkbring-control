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
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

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
    await logActivity({
      action: "catalog.upload",
      entityType: "catalog",
      entityLabel: file.name || "Файл с продукти",
      status: "uploaded",
      metadata: { rows: parsed.rows.length },
    });
    return json({ rows: parsed.rows, mapping: parsed.mapping });
  } catch (e) {
    return json({ error: (e as Error).message }, 422);
  }
}
