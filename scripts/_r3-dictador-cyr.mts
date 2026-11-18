import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
const state=(data as any).state; const r=state.rows.find((x:any)=>x.sku==="24098");
const src="Информацията за продукта е взета от официалния сайт на Dictador.";
let d:string=r.description;
d=d.replace(src,"___SRC___")
   .replace(/Dictador Ortodoxy Colombian Aged White Gin/g,"Диктадор Ортодокси Коломбиан Ейджд Уайт")
   .replace(/Dictador/g,"Диктадор")
   .replace("___SRC___",src);
r.description=d;
const {error}=await sb.from("catalog_review_batches").update({state} as never).eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c");
if(error){console.error(error.message);process.exit(1);}
console.log("head:", d.slice(0,90));
console.log("✅ body transliterated to Cyrillic (source note kept Latin)");
