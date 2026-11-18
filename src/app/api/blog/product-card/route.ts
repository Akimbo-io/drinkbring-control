/**
 * POST /api/blog/product-card — the „Смени продукта“ action in the blog editor.
 *
 * The editor sends the catalog product the person picked (by its shop URL, as
 * /api/products/search returns it) plus the card's „Най-добър за…“ line and
 * rank; this answers the finished card HTML, rendered by the SAME productCard()
 * the generator uses. Name, photo, price and link come from our products
 * mirror, never from the browser, so nobody can type a wrong price into an
 * article. Reads only: nothing is written here (the editor saves the article).
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { productCard } from "@/lib/blog-generate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { productUrl?: string; bestFor?: string; rank?: number };

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const productUrl = (body.productUrl ?? "").trim();
  if (!productUrl || productUrl.length > 500) {
    return NextResponse.json({ error: "Избери продукт от търсенето." }, { status: 400 });
  }
  const bestFor = (body.bestFor ?? "").trim().slice(0, 120);
  const rank = Number.isFinite(Number(body.rank)) ? Math.min(Math.max(Math.round(Number(body.rank)), 1), 20) : 1;

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json({ error: "needs SUPABASE_SERVICE_ROLE_KEY configured" }, { status: 503 });
  }
  const { data, error } = await sb
    .from("products")
    .select("id, name, category, price, image, url")
    .eq("url", productUrl)
    .limit(1)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const p = data as
    | { id: number; name: string | null; category: string | null; price: number | null; image: string | null; url: string | null }
    | null;
  if (!p || !p.name || !p.url || !p.image || p.price == null) {
    return NextResponse.json(
      { error: "Този продукт няма снимка или цена в каталога и не може да влезе в статия." },
      { status: 422 },
    );
  }
  // Our mirror can still hold a photo the shop has since removed (~1 in 30 old
  // products, 18 Nov 2026 sample). Refuse only a definite "gone" answer: a
  // timeout or a firewall hiccup must not block a good product.
  try {
    const res = await fetch(p.image, { signal: AbortSignal.timeout(8000) });
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410) {
      return NextResponse.json(
        { error: "Снимката на този продукт вече я няма в магазина. Избери друг продукт." },
        { status: 422 },
      );
    }
  } catch {
    /* network trouble: let it through, the photo is most likely fine */
  }
  const html = productCard(
    { id: p.id, name: p.name, category: p.category ?? "", priceEur: Number(p.price), image: p.image, url: p.url },
    bestFor,
    rank,
  ).trimStart();
  return NextResponse.json({ ok: true, html, image: p.image, name: p.name });
}
