/**
 * Does scene generation actually work right now? Take one product's existing
 * clean studio slide as the source and render just the "scene" slide. Prints
 * the scene URL on success, or the real error (OpenAI 401 / kie / etc.).
 *
 *   npx tsx --env-file=.env scripts/_test-scene-gen.mts
 */
import { createClient } from "@supabase/supabase-js";
import { generateProductImages } from "../src/lib/catalog-images";

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const { data } = await sb
  .from("catalog_review_batches")
  .select("state")
  .eq("id", "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c")
  .single();
const rows = (data as any).state.rows as any[];
const row = rows.find((r) => r.imageSlots?.clean);
if (!row) {
  console.error("no row with a clean slide found");
  process.exit(1);
}
const cleanUrl = row.imageSlots.clean as string;
console.log("product:", row.name);
console.log("using clean slide as source:", cleanUrl);
console.log("rendering scene… (~60-90s)\n");

const t0 = Date.now();
try {
  const res = await generateProductImages(
    { name: row.name, sku: row.sku ?? null, category: row.category ?? null },
    null,
    { slides: ["scene"], sourceRef: cleanUrl },
  );
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  console.log("ok:", res.ok);
  console.log("scene url:", res.slides?.scene ?? "(none)");
  console.log("paidSlides:", JSON.stringify(res.paidSlides));
  console.log("warnings:", JSON.stringify(res.warnings));
  if ((res as any).error) console.log("error:", (res as any).error);
} catch (e) {
  console.error("THREW:", (e as Error).message);
}
