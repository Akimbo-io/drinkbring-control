/**
 * Bulk-fill AI copy into a SAVED catalog review batch (the „Запази за Фрина"
 * hand-off, table catalog_review_batches). For every row still missing a
 * description it generates the SAME {description, subheading, seoDescription}
 * the per-row „опиши" button produces (POST /api/catalog/approve-product
 * action=describe), writing them straight back into the batch's state blob so
 * a reopened batch shows every product fully written and ready to upload.
 *
 *   npx tsx --env-file=.env scripts/_fill-batch-copy.mts [batchId] [--dry]
 *
 * Mirrors the endpoint exactly: mineProductKeywords(name, null, category) then
 * generateAiDescription({ name, category, brand_name: null,
 * original_description: specs, keywords }). Credits are metered once at the end
 * for the rows actually generated (same rate the button charges per click).
 */
import { createClient } from "@supabase/supabase-js";
import { generateAiDescription, mineProductKeywords } from "../src/lib/ai-enrichment";
import { costOf } from "../src/lib/credits/pricing";
import type { ReviewState, ReviewRow } from "../src/lib/sheet-review-store";

const BATCH_ID = process.argv[2]?.startsWith("--")
  ? "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c"
  : process.argv[2] ?? "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const DRY = process.argv.includes("--dry");
const LIMIT = (() => {
  const i = process.argv.indexOf("--limit");
  return i >= 0 ? Number(process.argv[i + 1]) || undefined : undefined;
})();
const CONCURRENCY = 5;
const SAVE_EVERY = 15;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const sb = createClient(url, key);

// --- read the batch --------------------------------------------------------
const { data: batch, error: readErr } = await sb
  .from("catalog_review_batches")
  .select("id, title, state")
  .eq("id", BATCH_ID)
  .maybeSingle();
if (readErr || !batch) {
  console.error("batch read failed:", readErr?.message ?? "not found");
  process.exit(1);
}
const state = (batch as { state: ReviewState }).state;
const rows = state.rows;
const needsCopy = rows
  .filter((r) => !r.description?.trim() && r.status !== "created")
  .slice(0, LIMIT ?? undefined);

console.log(`batch: ${(batch as { title: string }).title}`);
console.log(`rows: ${rows.length}  need copy: ${needsCopy.length}  (concurrency ${CONCURRENCY})`);
if (DRY) {
  console.log("\n--dry: not generating. First 5 that would be written:");
  for (const r of needsCopy.slice(0, 5)) console.log(`  • ${r.name}  [${r.category ?? "-"}]  specs=${r.specs ? "yes" : "no"}`);
  process.exit(0);
}
if (needsCopy.length === 0) {
  console.log("nothing to do — every row already has a description.");
  process.exit(0);
}

// --- generate one row (mirrors the describe endpoint), retry once ----------
async function describe(row: ReviewRow): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const keywords = await mineProductKeywords(row.name, null, row.category ?? null);
      const { description, subheading, seoDescription } = await generateAiDescription({
        name: row.name,
        category: row.category ?? null,
        brand_name: null,
        original_description: row.specs ?? null,
        keywords,
      });
      if (!description?.trim()) throw new Error("empty description");
      // Mutate in place — the whole `state` object is what we persist.
      row.description = description;
      row.subheading = subheading ?? "";
      if (seoDescription) row.seoDescription = seoDescription;
      row.status = "review";
      row.error = undefined;
      return true;
    } catch (e) {
      if (attempt === 2) {
        console.log(`  ✗ ${row.name}: ${(e as Error).message}`);
        return false;
      }
      await new Promise((r) => setTimeout(r, 3000)); // brief backoff, then retry
    }
  }
  return false;
}

async function persist(): Promise<void> {
  const { error } = await sb
    .from("catalog_review_batches")
    .update({ state })
    .eq("id", BATCH_ID);
  if (error) console.log(`  ! save failed: ${error.message}`);
}

// --- concurrency pool over the todo list -----------------------------------
let done = 0;
let ok = 0;
let failed = 0;
let cursor = 0;
const total = needsCopy.length;
const t0 = Date.now();

async function worker(): Promise<void> {
  for (;;) {
    const i = cursor++;
    if (i >= total) return;
    const row = needsCopy[i];
    const good = await describe(row);
    done++;
    if (good) ok++;
    else failed++;
    if (good) {
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      console.log(`[${done}/${total}] ✅ ${row.name}  (${secs}s)`);
    }
    if (done % SAVE_EVERY === 0) {
      await persist();
      console.log(`   … saved progress (${done}/${total})`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
await persist();

// --- meter the credits for what actually generated -------------------------
const per = costOf("product.description");
const totalCredits = per.credits * ok;
if (ok > 0) {
  const { error } = await sb.rpc("credits_record_usage", {
    p_action: "product.description",
    p_credits: totalCredits,
    p_raw_usd: Math.round(per.rawUsd * ok * 10000) / 10000,
    p_raw_eur: Math.round(per.rawEur * ok * 10000) / 10000,
    p_entity_type: "product",
    p_entity_id: null,
    p_entity_label: `Bulk описания: ${(batch as { title: string }).title} (${ok})`,
    p_actor_user_id: null,
    p_metadata: { batchId: BATCH_ID, generated: ok, failed },
  });
  if (error) console.log(`credit metering skipped: ${error.message}`);
}

console.log("─".repeat(60));
console.log(`generated ${ok}/${total}${failed ? `  (failed ${failed})` : ""}`);
console.log(`credits charged: ${totalCredits} (${per.credits}/product · €${(totalCredits * 0.01).toFixed(2)})`);
console.log(`elapsed ${((Date.now() - t0) / 60000).toFixed(1)} min`);
