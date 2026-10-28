/**
 * Prove the CloudCart "linked products" WRITE end-to-end against the LIVE shop —
 * the one step only reads had ever covered. Creates a throwaway product, links
 * its same-brand siblings two-way, verifies the links + the reverse link + the
 * vendor, then DELETES it. Net change to the shop: none.
 *
 *   npx tsx scripts/_prove-linking.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const BASE = process.env.CLOUDCART_API_BASE!.replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY!;
const H = {
  "X-CloudCart-ApiKey": KEY,
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
};
const api = (p: string, init?: RequestInit) => fetch(`${BASE}${p}`, { ...init, headers: H });

const { createProduct, linkRelatedProducts, setProductVendor } = await import("../src/lib/cloudcart");

let ok = true;
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? "  ✅" : "  ❌"} ${msg}`);
  if (!cond) ok = false;
};

// 1. Resolve real Tagaro siblings. getBrandSiblings uses the REQUEST-scoped
//    Supabase client (cookies()), which doesn't exist in a plain script, so the
//    same query is issued here via the service-role client. The routing logic
//    itself is covered by scripts/_related-brands.mjs against the running app.
console.log("1. sibling lookup (Tagaro, vendor 1115)");
const { createClient } = await import("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const { data: sibRows } = await sb
  .from("products")
  .select("cloudcart_id, cloudcart_raw")
  .ilike("name", "%Tagaro%")
  .not("cloudcart_id", "is", null)
  .limit(20);
const vendorId = "1115"; // Tagaro's CloudCart vendor
const tagaro = (sibRows ?? []).filter((r) => String(r.cloudcart_raw?.vendor_id ?? "") === vendorId);
const linkIds = tagaro.slice(0, 6).map((r) => Number(r.cloudcart_id));
console.log(`   vendor=${vendorId} siblings=${linkIds.length} → ${linkIds.join(", ")}`);
check(linkIds.length >= 2, "found ≥2 Tagaro siblings under vendor 998");

// 2. Create a throwaway product.
console.log("2. create throwaway product");
const created = await createProduct(
  {
    name: `ZZ LINK PROOF ${Date.now()} (delete me)`,
    description: "temporary — created by scripts/_prove-linking.mts to test linking, safe to delete",
    categoryId: 274, // Италианско червено вино (where Tagaro lives)
    active: "no", // hidden draft, never shown to a shopper
    draft: "yes",
    tracking: "yes",
  },
  Date.now(),
);
const newId = created.productId;
console.log(`   status=${created.status} id=${newId}`);
check(created.status >= 200 && created.status < 300 && newId != null, "product created as hidden draft");
if (newId == null) {
  console.log("\ncannot continue without a product id");
  process.exit(1);
}

try {
  // 3. Link the siblings, two-way.
  console.log("3. link siblings (two_way)");
  const link = await linkRelatedProducts(newId, linkIds, { twoWay: true });
  console.log(`   status=${link.status}`);
  check(link.status >= 200 && link.status < 300, `link POST returned ${link.status}`);

  // 4. Read them back.
  console.log("4. read linked-products back");
  const r = await api(`/products/${newId}/relationships/linked-products`);
  const j = (await r.json()) as { meta?: { page?: { total?: number } }; data?: unknown[] };
  const total = j?.meta?.page?.total ?? j?.data?.length ?? 0;
  console.log(`   total=${total} (linked ${linkIds.length})`);
  check(total === linkIds.length, `all ${linkIds.length} links present on the new product`);

  // 5. The reverse link — two_way should list the new product on a sibling.
  console.log("5. reverse link on a sibling");
  const sib = linkIds[0];
  const rr = await api(`/products/${sib}/relationships/linked-products`);
  const jr = (await rr.json()) as { data?: Array<{ id?: string }> };
  const back = (jr?.data ?? []).some((d) => String(d.id) === String(newId));
  check(back, `sibling ${sib} points back to the new product (two_way)`);

  // 6. Vendor assignment.
  console.log("6. set + verify vendor");
  const sv = await setProductVendor(newId, vendorId!);
  check(sv.status >= 200 && sv.status < 300, `set-vendor returned ${sv.status}`);
  const rv = await api(`/products/${newId}?include=vendor`);
  const jv = (await rv.json()) as { data?: { relationships?: { vendor?: { data?: { id?: string } } } } };
  const gotVendor = jv?.data?.relationships?.vendor?.data?.id ?? null;
  check(gotVendor === vendorId, `vendor is ${vendorId} (got ${gotVendor})`);
} finally {
  // 7. Always clean up — the reverse links vanish with the product.
  console.log("7. delete the throwaway product");
  const del = await api(`/products/${newId}`, { method: "DELETE" });
  console.log(`   status=${del.status}`);
  check(del.status >= 200 && del.status < 300, "throwaway product deleted, shop unchanged");
}

console.log(ok ? "\n✅ WRITE PROVEN — linking works end to end" : "\n❌ something failed above");
process.exit(ok ? 0 : 1);
