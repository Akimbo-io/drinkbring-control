import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getProduct } = await import("../src/lib/cloudcart");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const res:any = await getProduct(7973);
const a = res.data?.attributes ?? {};
const url = a.url_handle ? `https://drinkbring.com/${a.url_handle}` : null;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
const state=(data as any).state; const r=state.rows.find((x:any)=>x.sku==="23484");
r.duplicate = { productId: 7973, name: a.name ?? "Ardbeg Wee Beastie", price: 54, url, confidence: 1, tier: "likely" };
const {error}=await sb.from("catalog_review_batches").update({state} as never).eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c");
if(error){console.error(error.message);process.exit(1);}
console.log("✅ marked 23484 as duplicate of prod 7973:", a.name, "|", url);
