/**
 * Audit the ORIGINAL uploaded file directly (not the saved batch), the same way
 * the upload route parses it. Answers: how many rows, how many DISTINCT Кодове,
 * how many already exist in the shop (by real variant Код), duplicates within
 * the file, and whether the file lines up with the saved 190-row batch.
 * Read-only. Writes .out/source-file-audit.{md,json}.
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.SUPABASE_URL ??= process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

const FILE = process.argv[2] || "C:/Users/babas/Downloads/Стоки DrinkBring.xlsx";
const { parseSheetBuffer } = await import("../src/lib/sheet-parser");
const { getVariantIndexBySku } = await import("../src/lib/cloudcart");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");

const buf = fs.readFileSync(FILE);
const parsed = parseSheetBuffer(buf);
const rows = parsed.rows;
console.log("mapping:", JSON.stringify(parsed.mapping));
console.log(`file rows (with a name): ${rows.length}`);

// distinct codes / missing codes / duplicate codes within the file
const withCode = rows.filter((r) => r.sku && String(r.sku).trim());
const noCode = rows.filter((r) => !r.sku || !String(r.sku).trim());
const codeCount = new Map<string, typeof rows>();
for (const r of withCode) { const k = String(r.sku).trim(); (codeCount.get(k) ?? codeCount.set(k, []).get(k)!).push(r); }
const dupCodeInFile = [...codeCount.entries()].filter(([, rs]) => rs.length > 1);
const distinctCodes = codeCount.size;

// exact duplicate names (after the parser's volume-suffixing)
const nameCount = new Map<string, typeof rows>();
for (const r of rows) { const k = r.name.normalize("NFKC").toLowerCase().trim(); (nameCount.get(k) ?? nameCount.set(k, []).get(k)!).push(r); }
const dupNameInFile = [...nameCount.entries()].filter(([, rs]) => rs.length > 1);

console.log("fetching CloudCart variant index (real Кодове)...");
const { bySku } = await getVariantIndexBySku();
const inShop = withCode.filter((r) => bySku.has(String(r.sku).trim()));
const brandNew = withCode.filter((r) => !bySku.has(String(r.sku).trim()));

// line up against the saved 190-row batch
let batchNote = "batch not loaded";
try {
  const sb = getSupabaseAdminClient()!;
  const { data } = await sb.from("catalog_review_batches").select("state").eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
  // deno-lint-ignore no-explicit-any
  const brows: any[] = (data as any).state.rows;
  const bCodes = new Set(brows.map((r) => String(r.sku ?? "").trim()).filter(Boolean));
  const fCodes = new Set([...codeCount.keys()]);
  const inFileNotBatch = [...fCodes].filter((c) => !bCodes.has(c));
  const inBatchNotFile = [...bCodes].filter((c) => !fCodes.has(c));
  batchNote = `batch rows ${brows.length} · file distinct codes ${fCodes.size} · in file-not-batch ${inFileNotBatch.length} · in batch-not-file ${inBatchNotFile.length}`;
  console.log("\n" + batchNote);
  if (inFileNotBatch.length) console.log("  file-not-batch codes:", inFileNotBatch.slice(0, 20).join(", "));
  if (inBatchNotFile.length) console.log("  batch-not-file codes:", inBatchNotFile.slice(0, 20).join(", "));
} catch (e) { batchNote = "batch compare failed: " + (e as Error).message; console.log(batchNote); }

console.log(`\n================= SOURCE FILE AUDIT =================`);
console.log(`File:                       ${path.basename(FILE)}`);
console.log(`Rows (named):               ${rows.length}`);
console.log(`  with a Код:               ${withCode.length}`);
console.log(`  missing a Код:            ${noCode.length}`);
console.log(`Distinct Кодове:            ${distinctCodes}`);
console.log(`Already in shop (by Код):   ${inShop.length}   <- NOT new`);
console.log(`Genuinely NEW (by Код):     ${brandNew.length}`);
console.log(`\nSame Код twice in the file: ${dupCodeInFile.length}`);
for (const [c, rs] of dupCodeInFile) console.log(`  ${c} ×${rs.length}: ${rs.map((r) => r.name).join("  |  ")}`);
console.log(`\nExact duplicate NAME in the file: ${dupNameInFile.length}`);
for (const [, rs] of dupNameInFile) console.log(`  · ${rs.map((r) => `${r.sku}:${r.name}`).join("  ||  ")}`);
if (inShop.length) { console.log(`\nAlready-in-shop rows:`); for (const r of inShop) console.log(`  ${r.sku}  ${r.name}`); }
if (noCode.length) { console.log(`\nNo-Код rows:`); for (const r of noCode) console.log(`  ${r.name}`); }

const L: string[] = [];
L.push(`# Одит на оригиналния файл — ${path.basename(FILE)}`);
L.push(``);
L.push(`| Показател | Брой |`); L.push(`|---|---|`);
L.push(`| Редове (с име) | ${rows.length} |`);
L.push(`| С Код | ${withCode.length} |`);
L.push(`| Без Код | ${noCode.length} |`);
L.push(`| Различни Кодове | ${distinctCodes} |`);
L.push(`| **Вече в магазина (по Код)** | **${inShop.length}** |`);
L.push(`| **Наистина нови (по Код)** | **${brandNew.length}** |`);
L.push(``); L.push(`_${batchNote}_`);
if (dupCodeInFile.length) { L.push(``); L.push(`## Един и същ Код повече от веднъж`); for (const [c, rs] of dupCodeInFile) { L.push(`- **${c}** ×${rs.length}`); for (const r of rs) L.push(`  - ${r.name}`); } }
if (dupNameInFile.length) { L.push(``); L.push(`## Еднакво име повече от веднъж`); for (const [, rs] of dupNameInFile) L.push(`- ${rs.map((r) => `\`${r.sku}\` ${r.name}`).join(" · ")}`); }
if (inShop.length) { L.push(``); L.push(`## Вече в магазина (по Код)`); L.push(`| Код | Име |`); L.push(`|---|---|`); for (const r of inShop) L.push(`| ${r.sku} | ${r.name} |`); }
if (noCode.length) { L.push(``); L.push(`## Редове без Код`); for (const r of noCode) L.push(`- ${r.name}`); }
fs.mkdirSync(".out", { recursive: true });
fs.writeFileSync(path.join(".out", "source-file-audit.md"), L.join("\n"));
fs.writeFileSync(path.join(".out", "source-file-audit.json"), JSON.stringify({ mapping: parsed.mapping, rows: rows.length, withCode: withCode.length, noCode: noCode.map((r) => r.name), distinctCodes, inShop: inShop.map((r) => ({ sku: r.sku, name: r.name })), brandNewCount: brandNew.length, dupCodeInFile: dupCodeInFile.map(([c, rs]) => ({ code: c, names: rs.map((r) => r.name) })), dupNameInFile: dupNameInFile.map(([, rs]) => rs.map((r) => ({ sku: r.sku, name: r.name }))) }, null, 2));
console.log(`\nreport → .out/source-file-audit.md`);
