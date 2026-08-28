/**
 * Bulk-fill AI copy into a SAVED catalog review batch (catalog_review_batches).
 * For every row missing a description it generates the SAME
 * {description, subheading, seoDescription} the per-row „опиши" button produces
 * and writes it back into the batch's state blob.
 *
 *   npx tsx --env-file=.env scripts/_fill-batch-copy.mts [batchId] [flags]
 *
 * Flags:
 *   --dry          list what would be generated, do nothing
 *   --limit N      only the first N rows needing copy
 *   --apply-cache  DO NOT call the AI; just (re)write the local cache into the
 *                  batch. Free + instant. Use this to recover after the open
 *                  review tab overwrote the DB (its debounced auto-save clobbers
 *                  out-of-band writes — see review-sheet.tsx persist effect).
 *
 * Every generated row is cached to .uiverify/batch-copy-<id>.json as it lands,
 * so the expensive AI pass happens once; re-applying costs nothing. A re-run
 * prefers the cache over regenerating.
 */
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { generateAiDescription, mineProductKeywords } from "../src/lib/ai-enrichment";
import { costOf } from "../src/lib/credits/pricing";
import type { ReviewState, ReviewRow } from "../src/lib/sheet-review-store";

const argv = process.argv.slice(2);
const flag = (f: string) => argv.includes(f);
const BATCH_ID = argv.find((a) => !a.startsWith("--") && a !== String(limitVal())) ?? "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
function limitVal(): number | undefined {
  const i = argv.indexOf("--limit");
  return i >= 0 ? Number(argv[i + 1]) || undefined : undefined;
}
const DRY = flag("--dry");
const APPLY_CACHE = flag("--apply-cache");
const LIMIT = limitVal();
const CONCURRENCY = 5;
const SAVE_EVERY = 15;

type Copy = { description: string; subheading: string; seoDescription?: string };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const sb = createClient(url, key);

const CACHE_DIR = path.join(process.cwd(), ".uiverify");
const CACHE_FILE = path.join(CACHE_DIR, `batch-copy-${BATCH_ID}.json`);
fs.mkdirSync(CACHE_DIR, { recursive: true });
const cache: Record<string, Copy> = fs.existsSync(CACHE_FILE)
  ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"))
  : {};
function saveCache(): void {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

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
const title = (batch as { title: string }).title;

function applyCopy(row: ReviewRow, c: Copy): void {
  row.description = c.description;
  row.subheading = c.subheading ?? "";
  if (c.seoDescription) row.seoDescription = c.seoDescription;
  else delete row.seoDescription;
  row.status = "review";
  row.error = undefined;
}

async function persist(): Promise<void> {
  const { error } = await sb.from("catalog_review_batches").update({ state }).eq("id", BATCH_ID);
  if (error) console.log(`  ! save failed: ${error.message}`);
}

// --- apply-cache mode: write the cached copy back, no AI --------------------
if (APPLY_CACHE) {
  let applied = 0;
  for (const row of rows) {
    const c = cache[row.id];
    if (c && c.description?.trim()) {
      applyCopy(row, c);
      applied++;
    }
  }
  console.log(`cache entries: ${Object.keys(cache).length}  applied to rows: ${applied}/${rows.length}`);
  if (!DRY) await persist();
  console.log(DRY ? "(dry: not saved)" : "saved to DB. Open the batch fresh — no stale tab must be open.");
  process.exit(0);
}

const needsCopy = rows
  .filter((r) => !r.description?.trim() && r.status !== "created")
  .slice(0, LIMIT ?? undefined);

console.log(`batch: ${title}`);
console.log(`rows: ${rows.length}  need copy: ${needsCopy.length}  cached: ${Object.keys(cache).length}  (concurrency ${CONCURRENCY})`);
if (DRY) {
  for (const r of needsCopy.slice(0, 5)) console.log(`  • ${r.name}  cached=${!!cache[r.id]}`);
  process.exit(0);
}
if (needsCopy.length === 0) {
  console.log("nothing to do — every row already has a description.");
  process.exit(0);
}

// --- generate one row (mirrors the describe endpoint), retry once ----------
async function describe(row: ReviewRow): Promise<"cache" | "ai" | false> {
  if (cache[row.id]?.description?.trim()) {
    applyCopy(row, cache[row.id]); // free: reuse a prior generation
    return "cache";
  }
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
      const c: Copy = { description, subheading: subheading ?? "", seoDescription: seoDescription ?? undefined };
      cache[row.id] = c;
      saveCache(); // durable immediately — survives a DB clobber
      applyCopy(row, c);
      return "ai";
    } catch (e) {
      if (attempt === 2) {
        console.log(`  ✗ ${row.name}: ${(e as Error).message}`);
        return false;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return false;
}

let done = 0;
let aiCount = 0;
let cacheCount = 0;
let failed = 0;
let cursor = 0;
const total = needsCopy.length;
const t0 = Date.now();

async function worker(): Promise<void> {
  for (;;) {
    const i = cursor++;
    if (i >= total) return;
    const row = needsCopy[i];
    const res = await describe(row);
    done++;
    if (res === "ai") aiCount++;
    else if (res === "cache") cacheCount++;
    else failed++;
    if (res) {
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      console.log(`[${done}/${total}] ✅ ${res === "cache" ? "(cache) " : ""}${row.name}  (${secs}s)`);
    }
    if (done % SAVE_EVERY === 0) {
      await persist();
      console.log(`   … saved progress (${done}/${total})`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
await persist();

// --- meter credits ONLY for rows actually generated by the AI --------------
const per = costOf("product.description");
const totalCredits = per.credits * aiCount;
if (aiCount > 0) {
  const { error } = await sb.rpc("credits_record_usage", {
    p_action: "product.description",
    p_credits: totalCredits,
    p_raw_usd: Math.round(per.rawUsd * aiCount * 10000) / 10000,
    p_raw_eur: Math.round(per.rawEur * aiCount * 10000) / 10000,
    p_entity_type: "product",
    p_entity_id: null,
    p_entity_label: `Bulk описания: ${title} (${aiCount})`,
    p_actor_user_id: null,
    p_metadata: { batchId: BATCH_ID, generated: aiCount, fromCache: cacheCount, failed },
  });
  if (error) console.log(`credit metering skipped: ${error.message}`);
}

console.log("─".repeat(60));
console.log(`ok ${aiCount + cacheCount}/${total}  (ai ${aiCount}, cache ${cacheCount}${failed ? `, failed ${failed}` : ""})`);
console.log(`credits charged: ${totalCredits} (€${(totalCredits * 0.01).toFixed(2)})  · cache: ${CACHE_FILE}`);
console.log(`elapsed ${((Date.now() - t0) / 60000).toFixed(1)} min`);
