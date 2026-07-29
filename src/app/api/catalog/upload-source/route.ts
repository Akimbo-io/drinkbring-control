/**
 * POST /api/catalog/upload-source
 *
 * Receive an operator-supplied source photo (multipart `file`), store it durably,
 * and return its public URL. The caller sets that URL as the product's source and
 * regenerates the clean + scene slides from it. Touches no AI and no CloudCart.
 *
 * Body (multipart): file, name, sku?, productId?
 * Returns: { ok: true, url } | { error }
 */
import { getAuthUser, unauthorized } from "@/lib/auth";
import { validateSourceUpload, storeSourceImage, sourceKeyBase } from "@/lib/catalog-source-upload";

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

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ error: "Невалидни данни във формата." }, 400);
  }

  const file = fd.get("file");
  if (!(file instanceof File)) return json({ error: "Липсва файл (поле 'file')." }, 400);

  const bad = validateSourceUpload({ mime: file.type, size: file.size });
  if (bad) return json(bad, 400);

  const name = String(fd.get("name") ?? "").trim() || "product";
  const sku = ((fd.get("sku") as string) || "").trim() || null;
  const productIdRaw = (fd.get("productId") as string) || "";
  const productId = /^\d+$/.test(productIdRaw) ? Number(productIdRaw) : null;

  const buf = Buffer.from(await file.arrayBuffer());
  const keyBase = sourceKeyBase({ name, sku }, productId);
  const stored = await storeSourceImage({ buf, mime: file.type, keyBase });
  if ("error" in stored) return json(stored, 502);

  return json({ ok: true, url: stored.url });
}
