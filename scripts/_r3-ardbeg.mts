import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;

// 1) batch row 23484
const { data } = await sb.from("catalog_review_batches").select("state").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
const r = (data as any).state.rows.find((x:any)=>x.sku==="23484");
console.log("=== BATCH ROW 23484 ===");
console.log(JSON.stringify({sku:r?.sku,name:r?.name,duplicate:r?.duplicate,live:r?.live,linkedIds:r?.linkedIds,vendorId:r?.vendorId,alternatives:r?.alternatives},null,2));

// 2) mirror: any Ardbeg / Beastie by name?
const { data: byName } = await sb.from("products").select("id,name,price,url,sku").or("name.ilike.%ardbeg%,name.ilike.%beastie%,name.ilike.%ардбег%,name.ilike.%бийсти%");
console.log("\n=== MIRROR products matching Ardbeg/Beastie by name ===");
for(const p of ((byName??[]) as any[])) console.log(p.id, "| sku:", p.sku, "|", p.name);
if(!byName?.length) console.log("(none found by name)");

// 3) mirror: any product with sku 23484?
const { data: bySku } = await sb.from("products").select("id,name,sku,url").in("sku",[23484,"23484"] as any);
console.log("\n=== MIRROR products with sku 23484 ===");
for(const p of ((bySku??[]) as any[])) console.log(p.id, "| sku:", p.sku, "|", p.name);
if(!bySku?.length) console.log("(none — mirror has no product with sku 23484)");
