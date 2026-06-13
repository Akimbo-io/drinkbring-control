// One-off: why are only ~573 products "tracked" out of ~3000?
// Reads service-role key from .env, queries the live Supabase. Read-only.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split("\n")
    .filter((l) => l && !l.trimStart().startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const sb = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const count = async (table, mod) => {
  let q = sb.from(table).select("*", { count: "exact", head: true });
  if (mod) q = mod(q);
  const { count: c, error } = await q;
  if (error) return `ERR ${error.message}`;
  return c;
};

console.log("=== TOTALS ===");
console.log("products total:", await count("products"));
console.log("products active:", await count("products", (q) => q.eq("active", true)));
console.log("competitor_products_raw (scraped competitor listings):", await count("competitor_products_raw"));
console.log("competitor_prices (matched rows, all dates):", await count("competitor_prices"));

// distinct matched products via the latest view
const { data: latest, error: lerr } = await sb
  .from("competitor_prices_latest")
  .select("product_id")
  .limit(100000);
if (lerr) console.log("latest view err:", lerr.message);
else {
  const ids = new Set(latest.map((r) => r.product_id));
  console.log("DISTINCT products with a latest competitor price (= Следени):", ids.size);
}

console.log("\n=== RAW COMPETITOR LISTINGS PER SHOP ===");
const { data: shops } = await sb.from("competitor_shops").select("id, name");
for (const s of shops ?? []) {
  const c = await count("competitor_products_raw", (q) => q.eq("shop_id", s.id));
  const matched = await count("competitor_prices", (q) => q.eq("shop_id", s.id));
  console.log(`  ${s.name}: ${c} scraped → ${matched} matched rows`);
}

console.log("\n=== OUR CATALOG BY CATEGORY (top 25) ===");
const { data: cats } = await sb
  .from("product_category_counts")
  .select("name, count")
  .order("count", { ascending: false })
  .limit(25);
let shown = 0;
for (const c of cats ?? []) {
  console.log(`  ${String(c.count).padStart(5)}  ${c.name}`);
  shown += c.count;
}
console.log(`  (top 25 categories = ${shown} products)`);

// How many DISTINCT matched products fall in each of our categories?
console.log("\n=== MATCHED PRODUCTS BY CATEGORY ===");
const { data: matchedRows } = await sb
  .from("competitor_prices_latest")
  .select("product_id")
  .limit(100000);
const matchedIds = [...new Set((matchedRows ?? []).map((r) => r.product_id))];
// pull categories for matched products in chunks
const catCount = {};
for (let i = 0; i < matchedIds.length; i += 500) {
  const chunk = matchedIds.slice(i, i + 500);
  const { data: prods } = await sb
    .from("products")
    .select("category")
    .in("id", chunk);
  for (const p of prods ?? []) {
    const k = p.category || "(без категория)";
    catCount[k] = (catCount[k] || 0) + 1;
  }
}
const sortedCats = Object.entries(catCount).sort((a, b) => b[1] - a[1]);
for (const [k, v] of sortedCats.slice(0, 20)) {
  console.log(`  ${String(v).padStart(4)}  ${k}`);
}
console.log(`  total matched products: ${matchedIds.length}`);
