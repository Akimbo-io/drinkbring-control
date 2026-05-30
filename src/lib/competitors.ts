/**
 * Competitor data loaders. Reads from Supabase when configured; otherwise
 * returns empty results so the page renders an empty state.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type CompetitorShop = {
  id: string;
  name: string;
  domain: string;
  url: string | null;
  active: boolean;
};

export type CompetitorPriceRow = {
  productId: number;
  productName: string;
  productSku: string | null;
  productUrl: string | null;          // our drinkbring.com page
  ourPrice: number | null;
  lowestPrice: number | null;
  lowestShopId: string | null;
  lowestShopName: string | null;
  lowestShopUrl: string | null;       // competitor product page for the lowest offer
  matchConfidence: number | null;     // 0..1 — how sure we are it's the same SKU
  ourRank: number;
  totalShops: number;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getCompetitorShops(): Promise<CompetitorShop[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("competitor_shops")
    .select("id, name, domain, url, active")
    .order("name", { ascending: true });
  if (error) return [];
  return (data ?? []) as CompetitorShop[];
}

/**
 * Latest-day price comparison rows. Joins competitor_prices_latest with
 * products and ranks our price against each product's competitor set.
 */
export async function getCompetitorPriceRows(
  opts: { limit?: number } = {},
): Promise<CompetitorPriceRow[]> {
  const sb = await client();
  if (!sb) return [];
  const limit = opts.limit ?? 50;

  // Read products whose competitor_prices_latest has at least one row, joined.
  // PostgREST: select with embedded resource.
  const { data, error } = await sb
    .from("products")
    .select(
      `id, name, sku, price, url,
       competitor_prices_latest!inner (
         shop_id, price, currency, url, match_confidence,
         competitor_shops ( name )
       )`,
    )
    .limit(limit);
  if (error || !data) return [];

  const rows: CompetitorPriceRow[] = [];
  for (const p of data as unknown as Array<{
    id: number;
    name: string;
    sku: string | null;
    price: number | null;
    url: string | null;
    competitor_prices_latest: Array<{
      shop_id: string;
      price: number | null;
      currency: string;
      url: string | null;
      match_confidence: number | null;
      competitor_shops: { name: string } | null;
    }>;
  }>) {
    const comps = p.competitor_prices_latest.filter((c) => c.price != null);
    if (comps.length === 0) continue;
    let lowest = comps[0];
    for (const c of comps) {
      if ((c.price ?? Infinity) < (lowest.price ?? Infinity)) lowest = c;
    }
    const ourPrice = p.price ?? null;
    const allPrices = comps
      .map((c) => c.price)
      .filter((v): v is number => v != null);
    const totalShops = allPrices.length + (ourPrice != null ? 1 : 0);
    const ourRank =
      ourPrice == null ? totalShops : allPrices.filter((v) => v < ourPrice).length + 1;
    rows.push({
      productId: p.id,
      productName: p.name,
      productSku: p.sku,
      productUrl: p.url,
      ourPrice,
      lowestPrice: lowest.price,
      lowestShopId: lowest.shop_id,
      lowestShopName: lowest.competitor_shops?.name ?? lowest.shop_id,
      lowestShopUrl: lowest.url,
      matchConfidence: lowest.match_confidence,
      ourRank,
      totalShops,
    });
  }
  return rows;
}
