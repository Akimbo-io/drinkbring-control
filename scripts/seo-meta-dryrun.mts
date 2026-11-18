/**
 * Generate the SEO meta description for every product in the push queue and
 * print what each one WOULD get, next to what it gets today.
 *
 *   npx tsx --env-file=.env scripts/seo-meta-dryrun.mts [limit]
 *
 * Writes nothing: not the database, not CloudCart. This is the review pass
 * before the metas go live, since push/commit generates the same value at push
 * time (src/app/api/cloudcart/push/commit/route.ts).
 *
 * Output: a per-product before/after to stdout, plus .uiverify/seo-metas.json
 * and .uiverify/seo-metas.csv for reading in a spreadsheet.
 */
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { generateSeoDescription } from "../src/lib/ai-enrichment";
import { toMetaDescription } from "../src/lib/seo-text";

const LIMIT = Number(process.argv[2] ?? "0") || undefined;
const OUT = path.join(process.cwd(), ".uiverify");
fs.mkdirSync(OUT, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const sb = createClient(url, key);

type Row = {
  name: string;
  cloudcart_id: number | null;
  approved_text: string | null;
  proposed_description: string | null;
};

const { data, error } = await sb
  .from("products_pending_push")
  .select("name, cloudcart_id, approved_text, proposed_description")
  .order("ai_enriched_at", { ascending: false });
if (error) {
  console.error("query failed:", error.message);
  process.exit(1);
}

// The push sends approved_text when the operator has approved one, else the
// proposed AI description — mirror that so the dry run reflects reality.
const rows = (data as Row[])
  .map((r) => ({ ...r, text: (r.approved_text ?? r.proposed_description ?? "").trim() }))
  .filter((r) => r.text.length > 0)
  .slice(0, LIMIT ?? undefined);

console.log(`${rows.length} products in the push queue with text\n`);

const results: Array<{
  name: string;
  cloudcart_id: number | null;
  before: string;
  after: string | null;
  beforeLen: number;
  afterLen: number | null;
}> = [];

// Sequential on purpose: this is a background review pass, and the Anthropic
// account is shared with the interactive dashboard.
let failures = 0;
for (const [i, r] of rows.entries()) {
  const before = toMetaDescription(r.text);
  const after = await generateSeoDescription({ name: r.name, text: r.text });
  if (!after) failures++;
  results.push({
    name: r.name,
    cloudcart_id: r.cloudcart_id,
    before,
    after,
    beforeLen: before.length,
    afterLen: after?.length ?? null,
  });
  console.log(`${String(i + 1).padStart(3)}. ${r.name}`);
  console.log(`     сега  (${before.length}) ${before}`);
  console.log(`     ново  (${after?.length ?? 0}) ${after ?? "(генерирането не успя)"}\n`);
}

fs.writeFileSync(path.join(OUT, "seo-metas.json"), JSON.stringify(results, null, 2), "utf8");
const csv = [
  "cloudcart_id,name,before,after",
  ...results.map((r) =>
    [r.cloudcart_id ?? "", r.name, r.before, r.after ?? ""]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(","),
  ),
].join("\n");
fs.writeFileSync(path.join(OUT, "seo-metas.csv"), "﻿" + csv, "utf8");

const ok = results.filter((r) => r.after);
const overLong = ok.filter((r) => (r.afterLen ?? 0) > 160);
const truncatedBefore = results.filter((r) => r.before.endsWith("…"));
console.log("─".repeat(70));
console.log(`generated      ${ok.length}/${results.length}${failures ? ` (${failures} failed)` : ""}`);
console.log(`cut mid-thought today  ${truncatedBefore.length}/${results.length}`);
console.log(`over 160 chars now     ${overLong.length}`);
console.log(
  `median length  before ${median(results.map((r) => r.beforeLen))}  after ${median(ok.map((r) => r.afterLen!))}`,
);
console.log(`\n→ ${path.join(OUT, "seo-metas.csv")}`);

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
