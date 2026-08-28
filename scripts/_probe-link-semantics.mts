/**
 * Does POST /products/{id}/relationships/linked-products REPLACE or APPEND?
 * This decides whether a backfill can safely touch products that already have
 * hand-picked links. Tested on a throwaway, deleted at the end. Net change: none.
 *
 *   npx tsx scripts/_probe-link-semantics.mts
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

const { createProduct } = await import("../src/lib/cloudcart");

const idsOf = async (pid: number): Promise<string[]> => {
  const r = await api(`/products/${pid}/relationships/linked-products`);
  const j = (await r.json()) as { data?: Array<{ id?: string }> };
  return (j?.data ?? []).map((d) => String(d.id)).sort();
};
const post = (pid: number, ids: string[], twoWay: number) =>
  api(`/products/${pid}/relationships/linked-products`, {
    method: "POST",
    body: JSON.stringify({
      type: "linked-products",
      data: ids.map((id) => ({ type: "products", id, two_way: twoWay })),
    }),
  });

// Two disjoint pairs of real Tagaro sibling ids (vendor 1115).
const GROUP_A = ["8320", "8323"];
const GROUP_B = ["8316", "8315"];

const created = await createProduct(
  {
    name: `ZZ LINK SEMANTICS ${Date.now()} (delete me)`,
    description: "temporary — probes append-vs-replace, safe to delete",
    categoryId: 274,
    active: "no",
    draft: "yes",
    tracking: "no",
  },
  Date.now(),
);
const id = created.productId!;
console.log(`created throwaway ${id}\n`);

try {
  console.log("POST group A (no two_way):", GROUP_A.join(","));
  await post(id, GROUP_A, 0);
  const afterA = await idsOf(id);
  console.log("  now:", afterA.join(",") || "(none)");

  console.log("POST group B (no two_way):", GROUP_B.join(","));
  await post(id, GROUP_B, 0);
  const afterB = await idsOf(id);
  console.log("  now:", afterB.join(",") || "(none)");

  const appended = GROUP_A.every((x) => afterB.includes(x)) && GROUP_B.every((x) => afterB.includes(x));
  const replaced = GROUP_B.every((x) => afterB.includes(x)) && !GROUP_A.some((x) => afterB.includes(x));
  console.log(
    `\nverdict: ${
      appended ? "APPENDS (safe — existing links kept)" : replaced ? "REPLACES (a backfill must read-then-merge)" : "UNCLEAR — inspect above"
    }`,
  );

  // Does a duplicate POST create duplicates?
  console.log("\nPOST group B again (duplicate):", GROUP_B.join(","));
  await post(id, GROUP_B, 0);
  const afterDup = await idsOf(id);
  console.log("  now:", afterDup.join(",") || "(none)");
  console.log(`  duplicates: ${afterDup.length !== new Set(afterDup).size ? "YES" : "no (idempotent)"}`);
} finally {
  const del = await api(`/products/${id}`, { method: "DELETE" });
  console.log(`\ndeleted throwaway ${id} → ${del.status}`);
}
