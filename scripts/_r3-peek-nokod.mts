import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
process.env.SUPABASE_URL ??= process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
// deno-lint-ignore no-explicit-any
const rows:any[] = (data as any).state.rows;
console.log("NO-KOD ROWS:");
for (const r of rows.filter((r:any)=>!r.sku||!String(r.sku).trim())) console.log("  ", JSON.stringify({name:r.name,sku:r.sku,category:r.category,price:r.price}));
