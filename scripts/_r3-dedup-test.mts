import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
process.env.SUPABASE_URL ??= process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const { getVariantIndexBySku } = await import("../src/lib/cloudcart");
const { findCatalogDuplicates } = await import("../src/lib/catalog-dedup");
const index = await getVariantIndexBySku();
const rows = [
  { name: "АРДБЕГ 5Г. УИЙ БИЙСТИ 0.7/47.4", volume: "0.7", price: 54, sku: "23484" }, // exists (Код match)
  { name: "БАКАРДИ КАРТА БЛАНКА 0.7/37.5", volume: "0.7", price: 20, sku: "99999123" }, // new code
];
const res = await findCatalogDuplicates(rows as any, index);
for (let i=0;i<rows.length;i++){
  const d = res[i].duplicate;
  console.log(`${rows[i].sku} "${rows[i].name}" → ${d ? `DUP prod ${d.productId} conf ${d.confidence} "${d.name}"` : "no duplicate (new)"}`);
}
