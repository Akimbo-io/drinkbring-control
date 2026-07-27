import { createClient } from "@supabase/supabase-js";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const id = process.argv[2] ?? "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", id).single();
const rows = (data as any).state.rows.filter((r: any) => r.description?.trim());
console.log(`described rows: ${rows.length}\n`);
for (const r of rows.slice(0, Number(process.argv[3] ?? 2))) {
  console.log("NAME:", r.name, "| status:", r.status);
  console.log("ПОДЗАГЛАВИЕ:", r.subheading);
  console.log("SEO (" + (r.seoDescription?.length ?? 0) + "):", r.seoDescription);
  console.log("ОПИСАНИЕ (" + r.description.split(/\s+/).length + " думи):\n" + r.description);
  console.log("em-dash:", /—/.test(r.description + (r.subheading ?? "")), "| banned:", /купи сега|ТОП цена|DrinkBring/i.test(r.description));
  console.log("=".repeat(72));
}
