/** Prove the generated sample sheet parses exactly the way the upload route will. */
import fs from "node:fs";
import { parseSheetBuffer } from "../src/lib/sheet-parser";
import { resolveCategoryId } from "../src/lib/category-map";

const FILE = "docs/samples/Тестови продукти DrinkBring.xlsx";
const r = parseSheetBuffer(fs.readFileSync(FILE));
console.log("mapping:", JSON.stringify(r.mapping));
console.log("rows:", r.rows.length);
console.table(
  r.rows.map((x) => ({
    sku: x.sku,
    name: x.name.slice(0, 34),
    cat: x.category,
    catId: resolveCategoryId(x.category, x.country, x.name),
    price: x.price,
    qty: x.quantity,
  })),
);
console.log("specs (Rioja):", r.rows[4].specs);
if (r.rows.length !== 8) throw new Error(`expected 8 rows, got ${r.rows.length}`);
if (!r.mapping.name || !r.mapping.sku || !r.mapping.price) throw new Error("column mapping incomplete");
console.log("✅ sample sheet parses correctly");
