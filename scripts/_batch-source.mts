/** Batch reality-check: run the REAL production source lookup across a spread of
 *  real catalog products and classify each winner by what it would actually
 *  produce in the pipeline: FREE clean slide / watermarked slide / PAID AI
 *  fallthrough / no source at all. SerpAPI disabled (free); only the ~$0.001
 *  gpt-4o-mini gate spends. Read-only, nothing goes to CloudCart. */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import pLimit from "p-limit";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
delete process.env.SERPAPI_API_KEY;

const { findProductSourceImage } = await import("../src/lib/image-search");
let composeCleanStudio: ((b: Buffer) => Promise<Buffer | null>) | null = null;
try {
  ({ composeCleanStudio } = await import("../src/lib/catalog-images"));
} catch {
  console.log("(!) could not import composeCleanStudio — reporting source class only");
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// Pull in-stock products, then take up to 2 per category so the sample spans
// the catalog instead of clustering on one aisle.
const { data, error } = await supabase
  .from("products")
  .select("name, category, availability")
  .limit(1200);
if (error) throw error;
const byCat = new Map<string, Array<{ name: string; category: string | null }>>();
for (const r of (data ?? []) as Array<{ name: string; category: string | null; availability: string | null }>) {
  if (!r.name) continue;
  const c = r.category ?? "—";
  if (!byCat.has(c)) byCat.set(c, []);
  byCat.get(c)!.push({ name: r.name, category: r.category });
}
const sample: Array<{ name: string; category: string | null }> = [];
for (const [, rows] of byCat) sample.push(...rows.slice(0, 2));
const SAMPLE = sample.slice(0, 18);
console.log(`sampling ${SAMPLE.length} products across ${byCat.size} categories\n`);

const STOCK = /(alamy|dreamstime|shutterstock|istockphoto|123rf|depositphotos|gettyimages|stock\.adobe|bigstock|pngaaa)/i;

async function classify(p: { name: string; category: string | null }) {
  let winner: string | null = null;
  try {
    winner = await findProductSourceImage(p.name, p.category);
  } catch {
    winner = null;
  }
  if (!winner) return { ...p, outcome: "NO SOURCE", host: "", url: "" };
  const host = (() => {
    try {
      return new URL(winner).hostname.replace(/^www\./, "");
    } catch {
      return "?";
    }
  })();
  const stock = STOCK.test(winner);
  let composites: boolean | null = null;
  try {
    const buf = Buffer.from(
      await (await fetch(winner, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer(),
    );
    if (composeCleanStudio) composites = !!(await composeCleanStudio(buf));
  } catch {
    composites = null;
  }
  let outcome: string;
  if (composites === false) outcome = "PAID AI (compositor bails)";
  else if (stock) outcome = "WATERMARKED (stock comp)";
  else if (composites === true) outcome = "FREE clean slide";
  else outcome = "found (compose n/a)";
  return { ...p, outcome, host, url: winner };
}

const limit = pLimit(4);
const results = await Promise.all(SAMPLE.map((p) => limit(() => classify(p))));

console.log("RESULTS:");
for (const r of results) {
  console.log(
    `  [${r.outcome.padEnd(26)}] ${r.host.padEnd(22)} ${r.name.slice(0, 46)}`,
  );
}
const tally = new Map<string, number>();
for (const r of results) tally.set(r.outcome, (tally.get(r.outcome) ?? 0) + 1);
console.log("\nSUMMARY:");
for (const [k, v] of [...tally.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(v).padStart(2)}/${results.length}  ${((v / results.length) * 100).toFixed(0)}%  ${k}`);
}
const stockN = results.filter((r) => STOCK.test(r.url)).length;
console.log(`\n  stock-agency winners (watermark risk): ${stockN}/${results.length}`);
console.log("done.");
