import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
const rows:any[] = (data as any).state.rows;
// pick a whisky, vodka, rum
const picks = ["1174","24044","23252"];
for(const sku of picks){const r=rows.find(x=>x.sku===sku); if(!r)continue;
  console.log("\n===== "+sku+" · "+r.name+" =====\n"+r.description);}
// sanity: how many end with the source note?
const withSrc = rows.filter(r=>(r.description??"").includes("официалния сайт")).length;
const withCta = rows.filter(r=>(r.description??"").includes("DrinkBring")).length;
console.log("\n\n[rows with source note: "+withSrc+" | with CTA(DrinkBring): "+withCta+"]");
