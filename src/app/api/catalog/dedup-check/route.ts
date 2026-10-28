/**
 * POST /api/catalog/dedup-check
 *
 * „Провери за дубликати" on the review screen: re-run the duplicate check for
 * rows that are already in a review (including batches saved before the
 * stricter rules existed), against the shop as it is RIGHT NOW.
 *
 * READ-ONLY. Reads the live CloudCart variant index (exact Код) and the live
 * product names (strict name rules); falls back to the Supabase mirror for
 * names if that read fails. Writes nothing anywhere: the screen applies the
 * answer to its own rows through patchRow, like any other edit.
 *
 * Body: { rows: [{ id, name, sku?, volume? }] }
 *   →   { ok, source: "live" | "mirror", results: [{ id, duplicate, alternatives, live }] }
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { findCatalogDuplicates } from "@/lib/catalog-dedup";
import { getVariantIndexBySku, listProductNames } from "@/lib/cloudcart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Two full catalog reads (~31 pages each) through the 100 req/min pacing.
export const maxDuration = 120;

type InRow = { id?: unknown; name?: unknown; sku?: unknown; volume?: unknown };

const MAX_ROWS = 2000;

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: { rows?: InRow[] };
  try {
    body = (await req.json()) as { rows?: InRow[] };
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const rows = (Array.isArray(body.rows) ? body.rows : [])
    .slice(0, MAX_ROWS)
    .filter((r) => typeof r.id === "string" && typeof r.name === "string")
    .map((r) => ({
      id: r.id as string,
      name: r.name as string,
      sku: typeof r.sku === "string" ? r.sku : null,
      volume: typeof r.volume === "string" ? r.volume : null,
    }));
  if (rows.length === 0) {
    return NextResponse.json({ error: "Няма редове за проверка." }, { status: 400 });
  }

  // Both reads are best-effort; each failure degrades one signal only.
  const [indexRes, namesRes] = await Promise.allSettled([getVariantIndexBySku(), listProductNames()]);
  const index = indexRes.status === "fulfilled" ? indexRes.value : null;
  const names = namesRes.status === "fulfilled" && namesRes.value.length > 0 ? namesRes.value : null;
  if (!index && !names) {
    const why = indexRes.status === "rejected" ? (indexRes.reason as Error)?.message : "";
    return NextResponse.json(
      { error: `Магазинът не отговаря, опитай пак след малко.${why ? ` (${why.slice(0, 120)})` : ""}` },
      { status: 502 },
    );
  }

  // `names` null → findCatalogDuplicates reads the mirror itself.
  const dups = await findCatalogDuplicates(rows, index, names);

  const results = rows.map((r, i) => {
    const code = r.sku?.trim();
    const v = code && index ? index.bySku.get(code) : undefined;
    return {
      id: r.id,
      duplicate: dups[i]?.duplicate ?? null,
      alternatives: dups[i]?.alternatives ?? [],
      // Same shape as the upload route: absent = not checked, null = not in shop.
      live: index
        ? v
          ? { price: v.priceCents != null ? v.priceCents / 100 : null, qty: v.quantity, productId: v.productId }
          : null
        : undefined,
    };
  });

  return NextResponse.json({ ok: true, source: names ? "live" : "mirror", results });
}
