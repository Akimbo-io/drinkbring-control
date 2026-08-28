import { createClient } from "@supabase/supabase-js";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const id = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { data } = await sb
  .from("catalog_review_batches")
  .select("updated_at, total_count, done_count, remaining_count, state")
  .eq("id", id)
  .single();
const st = (data as any).state;
const rows = st.rows as any[];
const withDesc = rows.filter((r) => r.description?.trim()).length;
console.log("updated_at:", (data as any).updated_at);
console.log("rows:", rows.length, "| with description NOW:", withDesc);
const first = rows[0];
console.log("\nrow[0]:", first.name, "| status:", first.status);
console.log("  description len:", (first.description ?? "").length);
console.log("  subheading:", JSON.stringify(first.subheading));
console.log("  seoDescription:", JSON.stringify(first.seoDescription));
