/**
 * Bulk-prepare Студио + Марка slides (NO AI scene) for the NEW products in a
 * Microinvest sheet, then save them as one review batch Frina can open and tweak
 * from /catalog/queue.
 *
 * The AI „Сцена" is the slow, paid slide — skipping it means the whole run is
 * fast and mostly free (studio = code compositing; brand = cached real logo or a
 * free typographic card, a paid gpt-image-2 lift only where a logo needs one).
 *
 * Phases (each flag is additive):
 *   (no flag)             parse + reconcile, just REPORT how many are new
 *   --generate [--limit N] generate clean+brand for the new products, appending
 *                          each result to .out/bulk-prep/results.jsonl (resumable:
 *                          a re-run skips codes already done)
 *   --save                read the jsonl, build a ReviewState, insert the batch
 *
 *   npx tsx scripts/_bulk-prep-images.mts                       # report only
 *   npx tsx scripts/_bulk-prep-images.mts --generate --limit 3  # smoke test
 *   npx tsx scripts/_bulk-prep-images.mts --generate            # full run
 *   npx tsx scripts/_bulk-prep-images.mts --save                # save the batch
 */
import fs from "node:fs";
import path from "node:path";

// Load .env before the libs read process.env (CRLF-safe: a \r would poison keys).
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}

const args = process.argv.slice(2);
const argVal = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const FILE = argVal("--file") ?? "C:/Users/babas/Downloads/Стоки DrinkBring.xlsx";
const DO_GEN = args.includes("--generate");
const DO_SAVE = args.includes("--save");
const LIMIT = Number(argVal("--limit") ?? "0") || Infinity;
const CONC = Math.max(1, Number(argVal("--concurrency") ?? "3"));

const OUT_DIR = path.join(process.cwd(), ".out", "bulk-prep");
const JSONL = path.join(OUT_DIR, "results.jsonl");
fs.mkdirSync(OUT_DIR, { recursive: true });

const { parseSheetBuffer } = await import("../src/lib/sheet-parser");
const { getVariantIndexBySku, listCategories } = await import("../src/lib/cloudcart");
const { resolveCategoryId, applyCategoryNamePrefix } = await import("../src/lib/category-map");
const { generateProductImages } = await import("../src/lib/catalog-images");

type Rec = {
  sku: string | null;
  name: string;
  category: string | null;
  country: string | null;
  brand: string | null;
  price: number | null;
  quantity: number | null;
  specs: string | null;
  clean: string | null;
  brandImg: string | null;
  paid: string[];
  warnings: string[];
  ok: boolean;
  error: string | null;
};

// ---- parse + reconcile ------------------------------------------------------
console.log(`Файл: ${FILE}`);
const parsed = parseSheetBuffer(fs.readFileSync(FILE));
console.log(`Прочетени редове: ${parsed.rows.length}`);

let index: Awaited<ReturnType<typeof getVariantIndexBySku>> | null = null;
try {
  index = await getVariantIndexBySku();
  console.log(`Жив каталог: ${index.bySku.size} кода`);
} catch (e) {
  console.log(`⚠️ Не можах да прочета живия каталог (${(e as Error).message}) — третирам всичко като ново.`);
}

const isNew = (sku: string | null | undefined): boolean => {
  const c = sku?.trim();
  if (!c) return true; // no code = treat as new
  return index ? !index.bySku.get(c) : true;
};
const newRows = parsed.rows.filter((r) => isNew(r.sku));
const inShop = parsed.rows.length - newRows.length;
console.log(`\n📊 Нови: ${newRows.length}  ·  вече в магазина: ${inShop}\n`);

if (!DO_GEN && !DO_SAVE) {
  console.log("Само справка. Пусни с --generate за да направиш снимките.");
  process.exit(0);
}

const categories = await listCategories();

// ---- generate ---------------------------------------------------------------
if (DO_GEN) {
  // Resume: skip codes already recorded (any status) so a re-run only fills gaps.
  const done = new Set<string>();
  if (fs.existsSync(JSONL)) {
    for (const l of fs.readFileSync(JSONL, "utf8").split(/\r?\n/)) {
      if (!l.trim()) continue;
      try {
        const r = JSON.parse(l) as Rec;
        if (r.ok && (r.clean || r.brandImg)) done.add(r.sku ?? r.name);
      } catch {}
    }
  }
  const todo = newRows.filter((r) => !done.has(r.sku ?? r.name)).slice(0, LIMIT);
  console.log(`Ще генерирам ${todo.length} продукта (готови вече: ${done.size}, паралелно: ${CONC})\n`);

  const { default: pLimit } = await import("p-limit");
  const limit = pLimit(CONC);
  let ok = 0;
  let fail = 0;
  let paidTotal = 0;
  let n = 0;

  await Promise.all(
    todo.map((r) =>
      limit(async () => {
        const t0 = Date.now();
        let rec: Rec;
        try {
          const res = await generateProductImages(
            { name: r.name, sku: r.sku, category: r.category },
            null,
            { slides: ["clean", "brand"] },
          );
          rec = {
            sku: r.sku, name: r.name, category: r.category, country: r.country,
            brand: r.brand, price: r.price, quantity: r.quantity, specs: r.specs,
            clean: res.slides.clean ?? null, brandImg: res.slides.brand ?? null,
            paid: res.paidSlides, warnings: res.warnings ?? [],
            ok: res.ok && !!(res.slides.clean || res.slides.brand),
            error: res.error ?? null,
          };
        } catch (e) {
          rec = {
            sku: r.sku, name: r.name, category: r.category, country: r.country,
            brand: r.brand, price: r.price, quantity: r.quantity, specs: r.specs,
            clean: null, brandImg: null, paid: [], warnings: [], ok: false,
            error: (e as Error).message,
          };
        }
        fs.appendFileSync(JSONL, JSON.stringify(rec) + "\n");
        paidTotal += rec.paid.length;
        if (rec.ok) ok++; else fail++;
        const secs = ((Date.now() - t0) / 1000).toFixed(0);
        n++;
        console.log(
          `[${n}/${todo.length}] ${rec.ok ? "✅" : "❌"} ${r.name.slice(0, 50).padEnd(50)} ` +
            `студио:${rec.clean ? "✓" : "—"} марка:${rec.brandImg ? "✓" : "—"} ` +
            `${secs}s${rec.paid.length ? ` · платено:${rec.paid.join("+")}` : ""}` +
            `${rec.error ? ` · ${rec.error.slice(0, 40)}` : ""}`,
        );
      }),
    ),
  );

  console.log(`\n${"─".repeat(60)}`);
  console.log(`✅ Готови: ${ok}   ❌ Провалени: ${fail}   💳 Платени слайдове: ${paidTotal} (≈€${(paidTotal * 0.06).toFixed(2)})`);
  console.log(`Резултати: ${JSONL}`);
}

// ---- save as a review batch -------------------------------------------------
if (DO_SAVE) {
  if (!fs.existsSync(JSONL)) {
    console.error("Няма резултати за запазване — пусни първо --generate.");
    process.exit(1);
  }
  // Dedupe by code, keep the last (a re-run's newer result wins). Include ALL
  // new products — even the few with no slides — so the batch is the complete
  // set of 190 and the operator can regenerate a missing image in the UI rather
  // than the product being silently dropped.
  const byKey = new Map<string, Rec>();
  for (const l of fs.readFileSync(JSONL, "utf8").split(/\r?\n/)) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l) as Rec;
      byKey.set(r.sku ?? r.name, r);
    } catch {}
  }
  const recs = [...byKey.values()];
  const withImages = recs.filter((r) => r.clean || r.brandImg).length;
  console.log(`Запазвам партида с ${recs.length} продукта (${withImages} със снимки, ${recs.length - withImages} без)…`);

  const rows = recs.map((r, i) => {
    const categoryId = resolveCategoryId(r.category, r.country, r.name);
    const catName = categories.find((c) => c.id === categoryId)?.name;
    const imageSlots: Record<string, string> = {};
    if (r.clean) imageSlots.clean = r.clean;
    if (r.brandImg) imageSlots.brand = r.brandImg;
    return {
      id: `r${i}`,
      name: applyCategoryNamePrefix(r.name, catName),
      sku: r.sku,
      category: r.category,
      brand: r.brand,
      categoryId,
      price: r.price,
      quantity: r.quantity,
      live: null,
      specs: r.specs,
      duplicate: null,
      alternatives: [],
      status: "pending" as const,
      description: "",
      subheading: "",
      imageSlots,
      imageStatus: Object.keys(imageSlots).length ? ("ready" as const) : ("idle" as const),
    };
  });

  const state = { rows, mapping: parsed.mapping, fileName: path.basename(FILE) };

  const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
  const sb = getSupabaseAdminClient();
  if (!sb) {
    console.error("Липсва SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }
  // The admin client is untyped (no generated DB types), so the insert payload
  // infers as `never`; cast it. Runtime is fine — the row shape is correct.
  const payload = {
    title: `Нови продукти · снимки (студио+марка) · ${recs.length}`,
    file_name: path.basename(FILE),
    note: "Студио и Марка снимки са готови (без AI сцени). Отвори всеки продукт, добави описание и качи. Регенерирай снимка при нужда.",
    state,
  } as never;
  const { data, error } = await sb
    .from("catalog_review_batches")
    .insert(payload)
    .select("id")
    .single();
  if (error) {
    console.error("Записът се провали:", error.message);
    process.exit(1);
  }
  console.log(`\n✅ Партидата е запазена: ${(data as { id: string }).id}`);
  console.log(`Отвори я от /catalog/queue → „За одобрение".`);
}
