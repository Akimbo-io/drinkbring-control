/**
 * Prove the upload now sets shipping + weight + vendor on the live shop. Creates
 * a hidden throwaway product via the same lib functions the route uses, reads it
 * back, checks the fields, deletes it. Net change to the shop: none.
 *
 *   npx tsx scripts/_prove-upload-fields.mts
 */
import fs from "node:fs";
import path from "node:path";

for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const BASE = process.env.CLOUDCART_API_BASE!.replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY!;
const H = { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" };
const api = (p: string, init?: RequestInit) => fetch(`${BASE}${p}`, { ...init, headers: H });

const { createProduct, createVariant, setProductVendor } = await import("../src/lib/cloudcart");

let ok = true;
const check = (c: boolean, m: string) => {
  console.log(`  ${c ? "✅" : "❌"} ${m}`);
  if (!c) ok = false;
};

// Mirror the route: create (shipping yes, tracking yes) → variant (weight) → vendor.
const created = await createProduct(
  {
    name: `ZZ FIELDS PROOF ${Date.now()} (delete me)`,
    description: "temporary — proves shipping/weight/vendor, safe to delete",
    categoryId: 274, // Италианско червено вино
    active: "no",
    draft: "yes",
    tracking: "yes",
    shipping: "yes",
  },
  Date.now(),
);
const id = created.productId!;
console.log(`created ${id} (status ${created.status})`);
check(id != null, "product created");
if (id == null) process.exit(1);

try {
  const variant = await createVariant({
    productId: id,
    price: 1500,
    sku: "ZZ-PROOF",
    quantity: 0,
    weight: 1050, // as the route would estimate for a 750ml bottle
  });
  check(variant.variantId != null, `variant created (status ${variant.status})`);

  const sv = await setProductVendor(id, "1115"); // Tagaro
  check(sv.status >= 200 && sv.status < 300, `vendor set (status ${sv.status})`);

  // Read the product + variant back and confirm the fields stuck.
  const pr = await (await api(`/products/${id}?include=variant`)).json();
  const a = pr?.data?.attributes ?? {};
  const vendorRel = pr?.data?.relationships?.vendor?.data?.id ?? null;
  const v = (pr?.included ?? []).find((x: { type: string }) => x.type === "variants")?.attributes ?? {};
  console.log(`  read: shipping=${a.shipping} vendor=${vendorRel} weight=${v.weight}`);
  check(a.shipping === "yes", "shipping is yes");
  check(a.tracking === "yes", "tracking is yes (default since 28 Oct 2026)");
  check(String(vendorRel) === "1115", "vendor is Tagaro (1115)");
  check(Number(v.weight) === 1050, "variant weight is 1050g");
} finally {
  const del = await api(`/products/${id}`, { method: "DELETE" });
  check(del.status >= 200 && del.status < 300, `throwaway deleted (status ${del.status})`);
}

console.log(ok ? "\n✅ upload fields PROVEN" : "\n❌ something failed above");
process.exit(ok ? 0 : 1);
